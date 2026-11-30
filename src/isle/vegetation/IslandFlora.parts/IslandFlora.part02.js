		addLayer( 'log1', 'log1', buildFallenLog( 1117, true ), Math.ceil( c.log / 2 ), snagMat, false, U );

		// boulders: finely cut near, the coarse cut beyond midUnder (which also casts the near ones' far shadows)
		[ 2001, 2027, 2053 ].forEach( ( seed, i ) => {

			const cap = Math.ceil( c.boulder / 3 );
			const near = addLayer( 'boulder' + i, 'boulder' + i, buildBoulder( seed, false ), cap, snagMat, true, U );
			const far = addLayer( 'boulderLod' + i, 'boulder' + i, buildBoulder( seed, true ), cap, snagMat, true, U, cap );
			near.twin = far;
			far.lodOf = near;
			near.lod = { group: 'micro', level: 0, hasImp: false };
			far.lod = { group: 'micro', level: 1, hasImp: false };
			this.chains.push( { src: 'boulder' + i, near, mid: far, imp: null } );

		} );

		addLayer( 'coconut0', 'coconut0', buildCoconut( 5501 ), c.coconut, solidUnderMat, false, U );

		// ---- the imposter atlas and its card layers (one card geometry per plant: its tile's rectangle)
		this.imposterAtlas = null;
		if ( imposters.length ) {

			const t0 = performance.now();
			const { texture, tiles } = bakeImposterAtlas( imposters.map( ( e ) => ( { key: e.key, builder: e.builder, leafCanvas: e.leafCanvas } ) ) );
			this.imposterAtlas = texture;
			const impMat = createImposterMaterial( { atlas: texture, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius } );
			const impMatUnder = createImposterMaterial( { atlas: texture, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.microRadius } );
			for ( const e of imposters ) {

				const tile = tiles.get( e.key );
				if ( ! tile ) continue;
				const layer = addLayer( e.key, e.srcKey, buildImposterCard( tile ), e.cap, e.group === 'macro' ? impMat : impMatUnder, false, e.group === 'macro' ? M : U );
				layer.lod = { group: e.group, level: 2, hasImp: true };
				e.chain.imp = layer;

			}
			this.imposterBakeMs = performance.now() - t0;

		}
		// the layers of each cell set, for the rebuilds
		this.macroKeys = Object.keys( this.layers ).filter( ( k ) => this.layers[ k ].cells === M );
		this.microKeys = Object.keys( this.layers ).filter( ( k ) => this.layers[ k ].cells === U );
		this.chainOf = {};
		for ( const ch of this.chains ) this.chainOf[ ch.src ] = ch;

		this.macroCells = new Map();
		this.microCells = new Map();
		this.macroQueue = [];
		this.microQueue = [];
		this._macroCX = NaN;
		this._macroCZ = NaN;
		this._microCX = NaN;
		this._microCZ = NaN;
		this._ox = NaN;
		this._oz = NaN;
		this._macroDirty = true;
		this._microDirty = true;
		this._tick = 0;
		this._macroLX = this._macroLZ = this._microLX = this._microLZ = NaN;

		this._euler = new Euler();
		this._quat = new Quaternion();
		this._color = new Color();

	}

	// Sample island ecology at virtual coordinates (vx, vz) — NOW INCLUDES SHALLOW SWAMP & INLAND WATER!
	_sampleSite( vx, vz, allowWater = false ) {

		const data = this.data;
		const desc = data.descriptorAt( vx, vz );
		if ( ! desc ) return null;
		const grid = data.gridFor( desc );
		if ( ! grid ) return null;
		const lx = vx - desc.cx, lz = vz - desc.cz;
		const edge = desc.half - Math.max( Math.abs( lx ), Math.abs( lz ) );
		if ( edge < 25 ) return null;

		const h = data.worldHeightAt( vx, vz );
		if ( ! allowWater && h < 0.14 ) return null;
		if ( allowWater && h < - 2.6 ) return null;

		const wet = sampleIslandCode( grid, grid.wet, lx, lz );
		const body = sampleIslandCode( grid, grid.body, lx, lz );
		const nav = grid.navMask ? sampleIslandCode( grid, grid.navMask, lx, lz ) : 0;
		const fresh = sampleIslandField( grid, grid.fresh, lx, lz );
		const swamp = sampleIslandField( grid, grid.swamp, lx, lz );
		const sDist = sampleIslandField( grid, seaDistance( grid ), lx, lz );

		// Reject open deep sea (body === 1 below waterline), unless rocky coastal headland boulder zone
		const inInlandWater = ( body >= 2 || ( wet && body !== 1 ) ) && h < 0.08;
		if ( ! inInlandWater && h < - 0.35 ) return null;
		if ( ! allowWater && ( ( body >= 2 && h < 0.15 ) || ( wet && h < 0.14 ) ) ) return null;

		const hX1 = data.worldHeightAt( vx + 2.5, vz ), hX0 = data.worldHeightAt( vx - 2.5, vz );
		const hZ1 = data.worldHeightAt( vx, vz + 2.5 ), hZ0 = data.worldHeightAt( vx, vz - 2.5 );
		const gx = ( hX1 - hX0 ) / 5, gz = ( hZ1 - hZ0 ) / 5;
		const slope = Math.hypot( gx, gz );
		if ( ! inInlandWater && slope > 1.08 ) return null;

		const fx = grid.flowX ? sampleIslandField( grid, grid.flowX, lx, lz ) : 0;
		const fz = grid.flowZ ? sampleIslandField( grid, grid.flowZ, lx, lz ) : 0;
		const flow = Math.hypot( fx, fz );
		const dirX = grid.dirX ? sampleIslandField( grid, grid.dirX, lx, lz ) : gx;
		const dirZ = grid.dirZ ? sampleIslandField( grid, grid.dirZ, lx, lz ) : gz;

		return { grid, lx, lz, h, gx, gz, slope, wet, body, nav, flow, fresh, swamp, seaDist: sDist, inInlandWater, dirX, dirZ };

	}

	_pushRec( list, rx, y, rz, scaleY, scaleXZ, q, r, g, b ) {

		list.push( rx, y, rz, scaleY, q.x, q.y, q.z, q.w, r, g, b, scaleXZ );

	}

	// Subtle per-instance linear tint around neutral white (keeps authored SRGB botanical colors true!)
	_tint( hShift, sAmt, lVal ) {

		this._color.setHSL( hShift, sAmt, lVal, SRGBColorSpace );
		return this._color;

	}

	_generateMacroCell( cx, cz ) {

		const rand = mulberry32( hashCell( cx, cz, 0x91a7 ) );
		const vx0 = cx * MACRO_CELL, vz0 = cz * MACRO_CELL;
		const qDensity = this.tier.density * VEG_KEEP;

		// Quick 9-point land-or-shallow-wetland check (allows swamp basins below y=0!)
		let hasSite = false;
		for ( let j = 0; j <= 2 && ! hasSite; j ++ ) {

			for ( let i = 0; i <= 2; i ++ ) {

				if ( this.data.worldHeightAt( vx0 + ( 0.15 + i * 0.35 ) * MACRO_CELL, vz0 + ( 0.15 + j * 0.35 ) * MACRO_CELL ) > - 1.4 ) {

					hasSite = true;
					break;

				}

			}

		}
		if ( ! hasSite ) return { empty: true };

		const out = {
			palm0: [], palm1: [], palm2: [], palm3: [],
			tf0: [], tf1: [], tf2: [],
			bl0: [], bl1: [], bl2: [],
			ban0: [], ban1: [], ban2: [],
			mg0: [], mg1: [], mg2: [],
			cyp0: [], cyp1: [], cyp2: [],
			moss0: [], moss1: [],
			snag0: [], snag1: [],
		};
		let any = false;
		const STEP = 6.2; // tighter lattice for genuinely dense beach forests & lush dread swamps!

		for ( let gz = 0; gz < MACRO_CELL - 1e-4; gz += STEP ) {

			for ( let gx = 0; gx < MACRO_CELL - 1e-4; gx += STEP ) {

				const rx = gx + rand() * STEP;
				const rz = gz + rand() * STEP;
				const vx = vx0 + rx, vz = vz0 + rz;

				if ( this.spawnVirtual && Math.hypot( vx - this.spawnVirtual.x, vz - this.spawnVirtual.z ) < 5.5 ) continue;

				const s = this._sampleSite( vx, vz, true );
				if ( ! s ) continue;

				const grove = 0.5 + 0.88 * this._noiseA.fbm( vx * 0.0055, vz * 0.0055, 3 );
				const clearing = 0.5 + 0.88 * this._noiseB.fbm( vx * 0.013 + 7.1, vz * 0.013 - 4.3, 2 );
				const clump = 0.5 + 0.88 * this._noiseC.fbm( vx * 0.022 - 4.2, vz * 0.022 + 8.7, 2 );

				// ================================================================
				// HABITAT 1: DREAD SWAMP / BAYOU WETLANDS (Image 1 "STILLWATER"!)
				// ================================================================
				if ( s.swamp > 0.18 && s.h < 4.5 && s.h > - 1.15 ) {

					// Keep navigable sloughs & central boat channels strictly open!
					if ( s.nav === 1 || ( s.inInlandWater && s.h < - 0.95 ) ) continue;

					// Also check a small 4m radius around navigable water so tall trees frame channels gracefully without blocking boats
					const swampStr = sstep( 0.18, 0.52, s.swamp );
					const inShallows = s.h < 0.18;
					const onHummock = s.h >= 0.12 && s.h < 2.2;

					// Bald Cypress: towering majestic buttressed swamp giant with draped Spanish moss!
					const pCypress = ( inShallows ? 0.24 : onHummock ? 0.30 : 0.18 ) * swampStr * ( 0.65 + 0.65 * clump ) * qDensity;
					// Red Mangrove: dense interlocking stilt-root canopy standing straight in blackwater shallows & hummock rims!
					const pMangrove = ( inShallows ? 0.36 : onHummock ? 0.28 : 0.12 ) * swampStr * ( 0.60 + 0.70 * grove ) * qDensity;
					// Dread Swamp Dead Snags: haunting skeletal trees standing in eerie pockets
					const pSnag = ( inShallows ? 0.065 : 0.045 ) * swampStr * sstep( 0.38, 0.78, 1 - clump ) * qDensity;
					// Giant Tree Ferns on mossy swamp hummocks & humid wetland borders
					const pSwampTF = ( onHummock ? 0.14 : s.h >= 0.4 ? 0.18 : 0 ) * swampStr * qDensity;

					const roll = rand();
					if ( roll < pCypress ) {

						const variant = ( rand() * 3 ) | 0;
						const scale = 0.78 + rand() * 0.58;
						const scaleY = scale * ( 0.92 + rand() * 0.26 );
						this._euler.set( ( rand() - 0.5 ) * 0.05, rand() * TAU, ( rand() - 0.5 ) * 0.05 );
						this._quat.setFromEuler( this._euler );
						leanTree( s.grid.world, 'cypress', s.lx, s.lz, this._quat );
						const tc = this._tint( 0.25 + rand() * 0.05, 0.22 + rand() * 0.14, 0.56 + rand() * 0.16 ); // dark, brooding swamp green
						const yRoot = Math.max( s.h - 0.18, - 0.92 );
						this._pushRec( out[ 'cyp' + variant ], rx, yRoot, rz, scaleY, scale, this._quat, tc.r, tc.g, tc.b );

						// Drape gossamer Spanish Moss curtains under mature Bald Cypress boughs!
						if ( rand() < 0.78 ) {

							const mv = rand() < 0.5 ? 0 : 1;
							const mossH = yRoot + ( 9.5 + rand() * 4.5 ) * scaleY;
							const mc = this._tint( 0.20 + rand() * 0.04, 0.10, 0.70 + rand() * 0.12 );
							this._pushRec( out[ 'moss' + mv ], rx, mossH, rz, scale * ( 0.85 + rand() * 0.4 ), scale * 1.15, this._quat, mc.r, mc.g, mc.b );

						}
						any = true;
						continue;

					} else if ( roll < pCypress + pMangrove ) {

						const variant = ( rand() * 3 ) | 0;
						const scale = 0.76 + rand() * 0.56;
						const scaleY = scale * ( 0.86 + rand() * 0.26 );
						this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
						this._quat.setFromEuler( this._euler );
						leanTree( s.grid.world, 'mangrove', s.lx, s.lz, this._quat );
						const tc = this._tint( 0.27 + rand() * 0.05, 0.24 + rand() * 0.14, 0.54 + rand() * 0.16 );
						const yRoot = Math.max( s.h - 0.12, - 0.85 );
						this._pushRec( out[ 'mg' + variant ], rx, yRoot, rz, scaleY, scale, this._quat, tc.r, tc.g, tc.b );

						// Occasional Spanish moss festoon on older swamp mangroves
						if ( rand() < 0.30 ) {

							const mv = rand() < 0.5 ? 0 : 1;
							const mossH = yRoot + ( 5.5 + rand() * 2.2 ) * scaleY;
							const mc = this._tint( 0.21, 0.10, 0.92 );
							this._pushRec( out[ 'moss' + mv ], rx, mossH, rz, scale * 0.72, scale * 0.95, this._quat, mc.r, mc.g, mc.b );

						}
						any = true;
						continue;

					} else if ( roll < pCypress + pMangrove + pSnag ) {

						const variant = rand() < 0.5 ? 0 : 1;
						const scale = 0.78 + rand() * 0.62;
						this._euler.set( ( rand() - 0.5 ) * 0.12, rand() * TAU, ( rand() - 0.5 ) * 0.12 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.11, 0.08, 0.88 + rand() * 0.18 );
						this._pushRec( out[ 'snag' + variant ], rx, Math.max( s.h - 0.15, - 0.88 ), rz, scale, scale, this._quat, tc.r, tc.g, tc.b );
						any = true;
						continue;

					} else if ( roll < pCypress + pMangrove + pSnag + pSwampTF ) {

						const variant = ( rand() * 3 ) | 0;
						const scale = 0.72 + rand() * 0.52;
						this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
						this._quat.setFromEuler( this._euler );
						leanTree( s.grid.world, 'treefern', s.lx, s.lz, this._quat );
						const tc = this._tint( 0.27 + rand() * 0.04, 0.24, 0.58 + rand() * 0.16 );
						this._pushRec( out[ 'tf' + variant ], rx, s.h - 0.15, rz, scale, scale, this._quat, tc.r, tc.g, tc.b );
						any = true;
						continue;

					}

				}

				// Below waterline outside wetlands -> skip land canopy
				if ( s.h < 0.22 || s.inInlandWater ) continue;

				// ================================================================
				// HABITAT 2: ESTUARINE COASTAL MANGROVE FRINGE (River mouths & sheltered lagoons)
				// ================================================================
				if ( s.body === 6 || ( s.fresh > 0.35 && s.seaDist < 120 && s.h < 2.2 ) ) {

					if ( rand() < 0.32 * qDensity ) {

						const variant = ( rand() * 3 ) | 0;
						const scale = 0.72 + rand() * 0.48;
						this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
						this._quat.setFromEuler( this._euler );
						leanTree( s.grid.world, 'mangrove', s.lx, s.lz, this._quat );
						const tc = this._tint( 0.28 + rand() * 0.04, 0.22, 0.64 + rand() * 0.16 );
						this._pushRec( out[ 'mg' + variant ], rx, s.h - 0.15, rz, scale, scale, this._quat, tc.r, tc.g, tc.b );
						any = true;
						continue;

					}

				}

				// ================================================================
				// HABITAT 3: DENSE BEACH TROPICAL FOREST, WOODLAND CREEKS & UPLAND RAINFOREST
				// ================================================================
				const inBeachForest = sstep( 1.05, 2.3, s.h ) * ( 1 - sstep( 55, 165, s.seaDist ) ) * ( 1 - sstep( 0.44, 0.68, s.slope ) );
				const inBackBeach = sstep( 1.0, 2.1, s.h ) * ( 1 - sstep( 26, 75, s.seaDist ) ) * ( 1 - sstep( 0.40, 0.64, s.slope ) );

				// 1) Coconut Palms: LUSH, DENSE coastal beach groves leaning seawards + sunny lagoon & hill stands!
				const coastPalm = inBackBeach * ( 0.55 + 0.45 * sstep( 0.20, 0.66, clump ) );
				const lakePalm = s.fresh * sstep( 0.35, 1.4, s.h ) * ( 1 - sstep( 18, 45, s.h ) ) * ( 1 - sstep( 0.36, 0.58, s.slope ) ) * 0.42;
				const inlandPalm = sstep( 2.2, 7.0, s.h ) * ( 1 - sstep( 90, 170, s.h ) ) * ( 1 - sstep( 0.5, 0.85, s.slope ) ) * sstep( 0.26, 0.66, grove ) * 0.30;
				const pPalm = Math.max( coastPalm * 0.56, inBeachForest * 0.34, lakePalm, inlandPalm ) * qDensity;

				// 2) Tropical Broadleaf Canopy: DENSE coastal tropical jungle wall right behind beaches + riverside woodland (Image 6) + lush upland rainforest!
				const beachCanopy = inBeachForest * sstep( 1.85, 3.6, s.h ) * ( 0.44 + 0.42 * sstep( 0.24, 0.68, grove ) );
				const uplandForest = sstep( 6.0, 18.0, s.h ) * ( 1 - sstep( 185, 290, s.h ) ) * sstep( 0.30, 0.68, grove ) * sstep( 0.22, 0.62, clearing ) * 0.48;
				// continuous lowland + hillside rainforest: no bare lawns between the beach jungle
				// and the mountains; thins (never vanishes) in clearings, climbs steep slopes
				const hillForest = sstep( 2.3, 6.0, s.h ) * ( 1 - sstep( 200, 300, s.h ) ) * ( 0.42 + 0.58 * sstep( 0.18, 0.66, grove ) ) * ( 0.45 + 0.55 * sstep( 0.16, 0.58, clearing ) ) * 0.40 * ( 1 - Math.min( s.swamp * 3, 1 ) );
				const creekWoodland = s.fresh * sstep( 0.45, 2.2, s.h ) * ( 1 - sstep( 0.42, 0.65, s.slope ) ) * 0.46;
				const pBroad = Math.max( beachCanopy * 0.46, uplandForest, creekWoodland, hillForest ) * ( 1 - sstep( 0.68, 1.0, s.slope ) ) * qDensity;

				// 3) Giant Tropical Banana / Heliconia Fans: packing the mid-story right behind the white sand beach & along creeks (Image 3!)
				const beachBanana = inBeachForest * sstep( 1.35, 2.8, s.h ) * ( 1 - sstep( 18, 42, s.h ) ) * ( 0.45 + 0.55 * sstep( 0.28, 0.72, clump ) );
				const humidBanana = Math.max( s.fresh * 0.72, sstep( 5, 22, s.h ) * sstep( 0.45, 0.78, grove ) * 0.55 ) * ( 1 - sstep( 65, 115, s.h ) );
				const pBanana = Math.max( beachBanana * 0.36, humidBanana * 0.24 ) * ( 1 - sstep( 0.55, 0.85, s.slope ) ) * qDensity;

				// 4) Giant Tree Ferns: humid valleys, river/creek canyons, shadowed jungle hillsides
				const humidTF = Math.max( s.fresh * 0.90, inBeachForest * 0.45, sstep( 10, 32, s.h ) * sstep( 0.40, 0.74, grove ) * 0.75 );
				const pTreeFern = Math.max( humidTF, sstep( 3, 12, s.h ) * sstep( 0.3, 0.7, clump ) * 0.55 ) * sstep( 0.4, 1.8, s.h ) * ( 1 - sstep( 140, 230, s.h ) ) * ( 1 - sstep( 0.62, 0.95, s.slope ) ) * 0.24 * qDensity;

				const roll = rand();
				if ( roll < pPalm ) {

					const variant = ( rand() * 4 ) | 0;
					const leanInfo = this.palmLeans[ variant ];
					const seaYaw = Math.atan2( - s.dirZ, - s.dirX ) + ( rand() - 0.5 ) * 1.25;
					const scale = 0.80 + rand() * 0.56;
					this._euler.set( ( rand() - 0.5 ) * 0.08, leanInfo.a - seaYaw, ( rand() - 0.5 ) * 0.08 );
					this._quat.setFromEuler( this._euler );
					leanTree( s.grid.world, 'palm', s.lx, s.lz, this._quat );
					const tc = this._tint( 0.24 + rand() * 0.04, 0.14 + rand() * 0.10, 0.90 + rand() * 0.16 );
					this._pushRec( out[ 'palm' + variant ], rx, s.h - 0.20, rz, scale * ( 0.86 + rand() * 0.28 ), scale, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < pPalm + pBroad ) {

					const variant = ( rand() * 3 ) | 0;
					const scale = 0.74 + Math.pow( rand(), 0.82 ) * 0.72;
					this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
					this._quat.setFromEuler( this._euler );
					leanTree( s.grid.world, 'broadleaf', s.lx, s.lz, this._quat );
					const tc = this._tint( 0.25 + rand() * 0.06, 0.14 + rand() * 0.14, 0.84 + rand() * 0.20 );
					this._pushRec( out[ 'bl' + variant ], rx, s.h - 0.24, rz, scale * ( 0.86 + rand() * 0.26 ), scale, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < pPalm + pBroad + pBanana ) {

					const variant = ( rand() * 3 ) | 0;
					const scale = 0.78 + rand() * 0.62;
					this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
					this._quat.setFromEuler( this._euler );
					leanTree( s.grid.world, 'banana', s.lx, s.lz, this._quat );
					const tc = this._tint( 0.26 + rand() * 0.04, 0.16, 0.88 + rand() * 0.16 );
					this._pushRec( out[ 'ban' + variant ], rx, s.h - 0.14, rz, scale * ( 0.88 + rand() * 0.26 ), scale, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < pPalm + pBroad + pBanana + pTreeFern ) {

					const variant = ( rand() * 3 ) | 0;
					const scale = 0.72 + rand() * 0.56;
					this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
					this._quat.setFromEuler( this._euler );
					leanTree( s.grid.world, 'treefern', s.lx, s.lz, this._quat );
					const tc = this._tint( 0.25 + rand() * 0.04, 0.14, 0.88 + rand() * 0.16 );
					this._pushRec( out[ 'tf' + variant ], rx, s.h - 0.16, rz, scale * ( 0.88 + rand() * 0.24 ), scale, this._quat, tc.r, tc.g, tc.b );
					any = true;

				}

			}

		}

		if ( ! any ) return { empty: true };
		const packed = { empty: false };
		for ( const k in out ) packed[ k ] = out[ k ].length ? new Float32Array( out[ k ] ) : null;
		return packed;

	}

	_generateMicroCell( cx, cz ) {

		const rand = mulberry32( hashCell( cx, cz, 0x5c3d ) );
		const vx0 = cx * MICRO_CELL, vz0 = cz * MICRO_CELL;
		const qDensity = this.tier.density * VEG_KEEP;

		let hasSite = false;
		for ( const [ ox, oz ] of [ [ 0.5, 0.5 ], [ 0.15, 0.15 ], [ 0.85, 0.15 ], [ 0.15, 0.85 ], [ 0.85, 0.85 ] ] ) {

			if ( this.data.worldHeightAt( vx0 + ox * MICRO_CELL, vz0 + oz * MICRO_CELL ) > - 2.2 ) {

				hasSite = true;
				break;

			}

		}
		if ( ! hasSite ) return { empty: true };

		const out = {
			shrub0: [], shrub1: [], shrub2: [],
			sedge0: [], sedge1: [],
			reed0: [], reed1: [],
			lily0: [], lily1: [],
			calamites0: [], calamites1: [],
			knees0: [], knees1: [],
			log0: [], log1: [],
			boulder0: [], boulder1: [], boulder2: [],
			coconut0: [],
		};
		let any = false;
		const STEP = 2.45;

		for ( let gz = 0; gz < MICRO_CELL - 1e-4; gz += STEP ) {

			for ( let gx = 0; gx < MICRO_CELL - 1e-4; gx += STEP ) {

				const rx = gx + rand() * STEP;
				const rz = gz + rand() * STEP;
				const vx = vx0 + rx, vz = vz0 + rz;

				const s = this._sampleSite( vx, vz, true );
				if ( ! s ) continue;

				const patch = 0.5 + 0.88 * this._noiseA.fbm( vx * 0.024 - 3.7, vz * 0.024 + 5.9, 2 );
				const micro = 0.5 + 0.88 * this._noiseB.fbm( vx * 0.055 + 1.9, vz * 0.055 - 8.2, 2 );
				const wetBank = Math.max( s.fresh, s.swamp );

				// ================================================================
				// A. AQUATIC & SEMI-AQUATIC SWAMP / LAKE / RIVER WATER PROPS
				// ================================================================
				if ( s.inInlandWater ) {

					if ( s.nav === 1 ) continue; // never clutter open navigable boat sloughs!
					const roll = rand();

					// 1) Floating Lily Pad & Lotus Carpets in calm shallow swamp pools & quiet lake coves (Image 1!)
					if ( s.h < - 0.12 && s.h > - 2.45 && s.flow < 0.24 && patch > 0.44 ) {

						const pLily = ( s.swamp > 0.22 ? 0.34 : 0.16 ) * qDensity;
						if ( roll < pLily ) {

							const v = rand() < 0.5 ? 0 : 1;
							const sc = 0.78 + rand() * 0.68;
							this._euler.set( 0, rand() * TAU, 0 );
							this._quat.setFromEuler( this._euler );
							const tc = this._tint( 0.24 + rand() * 0.05, 0.14, 0.90 + rand() * 0.16 );
							// Anchor right on the water surface (y = 0)
							this._pushRec( out[ 'lily' + v ], rx, 0.0, rz, 1.0, sc, this._quat, tc.r, tc.g, tc.b );
							any = true;
							continue;

						}

					}

					// 2) Shallow emergent marsh cattails & reeds (-0.68m .. +0.08m)
					if ( s.h > - 0.68 && s.flow < 0.32 && patch > 0.36 ) {

						const pReed = ( s.swamp > 0.22 ? 0.38 : 0.24 ) * qDensity;
						if ( roll < pReed ) {

							const v = rand() < 0.5 ? 0 : 1;
							const sc = 0.82 + rand() * 0.65;
							this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
							this._quat.setFromEuler( this._euler );
							const tc = this._tint( 0.22 + rand() * 0.05, 0.12, 0.90 + rand() * 0.14 );
							this._pushRec( out[ 'reed' + v ], rx, s.h - 0.04, rz, sc * ( 0.9 + rand() * 0.25 ), sc, this._quat, tc.r, tc.g, tc.b );
							any = true;
							continue;

						}

					}

					// 3) Cypress Knees poking out of dark swamp shallows
					if ( s.swamp > 0.24 && s.h > - 0.65 && roll < 0.20 * qDensity ) {

						const v = rand() < 0.5 ? 0 : 1;
						const sc = 0.72 + rand() * 0.58;
						this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.10, 0.08, 0.90 + rand() * 0.14 );
						this._pushRec( out[ 'knees' + v ], rx, s.h - 0.04, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;
						continue;

					}

					// 4) Emergent Calamites / Horsetails in wet swamp shallows
					if ( s.swamp > 0.24 && s.h > - 0.55 && roll < 0.30 * qDensity ) {

						const v = rand() < 0.5 ? 0 : 1;
						const sc = 0.75 + rand() * 0.55;
						this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.24, 0.14, 0.90 );
						this._pushRec( out[ 'calamites' + v ], rx, s.h - 0.04, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;
						continue;

					}

					// 5) Half-submerged mossy swamp logs & river boulders
					if ( s.h > - 0.50 && roll < 0.06 * qDensity ) {

						if ( s.swamp > 0.25 ) {

							const v = rand() < 0.5 ? 0 : 1;
							const sc = 0.75 + rand() * 0.55;
							this._euler.set( ( rand() - 0.5 ) * 0.12, rand() * TAU, ( rand() - 0.5 ) * 0.12 );
							this._quat.setFromEuler( this._euler );
							const tc = this._tint( 0.14, 0.08, 0.88 + rand() * 0.16 );
							this._pushRec( out[ 'log' + v ], rx, s.h + 0.05, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
							any = true;

						} else if ( s.fresh > 0.25 ) {

							// Smooth mossy river rocks sticking out of woodland streams (Image 6!)
							const v = ( rand() * 3 ) | 0;
							const sc = 0.45 + rand() * 0.72;
							this._euler.set( ( rand() - 0.5 ) * 0.15, rand() * TAU, ( rand() - 0.5 ) * 0.15 );
							this._quat.setFromEuler( this._euler );
							const tc = this._tint( 0.31, 0.32, 0.78 + rand() * 0.16 ); // mossy river stone
							this._pushRec( out[ 'boulder' + v ], rx, s.h + 0.08, rz, sc * 0.72, sc, this._quat, tc.r, tc.g, tc.b );
							any = true;

						}

					}
					continue;

				}

				// ================================================================
				// B. DRY LAND, SWAMP HUMMOCKS, BEACHES & ROCKY HEADLANDS
				// ================================================================
				const isCoastalBeach = s.seaDist < 52 && s.fresh < 0.15 && s.swamp < 0.15;

				// Sculpted coastal boulders along rocky headlands & coves (Images 3/4/5) + driftwood on upper swash
				if ( isCoastalBeach && s.h < 1.35 ) {

					if ( s.h > - 0.3 && ( s.slope > 0.12 || micro > 0.86 ) && micro > 0.56 && rand() < ( 0.12 + 0.12 * sstep( 0.12, 0.4, s.slope ) ) * qDensity ) {

						const v = ( rand() * 3 ) | 0;
						const sc = 0.65 + rand() * 1.35;
						this._euler.set( ( rand() - 0.5 ) * 0.22, rand() * TAU, ( rand() - 0.5 ) * 0.22 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.11, 0.06, 0.92 + rand() * 0.16 );
						this._pushRec( out[ 'boulder' + v ], rx, s.h - 0.14, rz, sc * 0.85, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;

					} else if ( s.h > 0.72 && s.slope < 0.18 && patch > 0.68 && rand() < 0.018 * qDensity ) {

						const v = rand() < 0.5 ? 0 : 1;
						const sc = 0.68 + rand() * 0.52;
						this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
						this._quat.setFromEuler( this._euler );
						const tc = this._tint( 0.10, 0.06, 1.05 + rand() * 0.15 ); // sun-bleached beach driftwood
						this._pushRec( out[ 'log' + v ], rx, s.h - 0.05, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
						any = true;

					}
					continue;

				}

				const inBeachJungle = s.seaDist < 120 && s.h >= 1.35 && s.h < 22 && s.swamp < 0.18;
				const inSwampBank = s.swamp > 0.22 && s.h < 3.6;
				const inCreekBank = s.fresh > 0.25 && s.swamp < 0.25 && s.h < 3.2;

				const pReed = ( inSwampBank && s.h < 1.35 ? 0.24 * s.swamp : inCreekBank && s.h < 1.1 ? 0.16 * s.fresh : 0 ) * qDensity;
				const pKnees = inSwampBank && s.h < 1.4 && patch > 0.42 ? 0.18 * s.swamp * qDensity : 0;
				const pCalamites = wetBank > 0.22 && s.h < 2.2 && s.slope < 0.38 ? wetBank * sstep( 0.30, 0.70, patch ) * 0.22 * qDensity : 0;

				// Dense overlapping tropical shrubs behind the beach & on swamp hummocks (Image 3 & Image 1!)
				const pShrub = (
					( inBeachJungle ? 0.38 * sstep( 0.22, 0.68, patch * 0.6 + micro * 0.4 ) : 0 ) +
					( inSwampBank && s.h > 0.25 ? 0.24 * s.swamp : 0 ) +
					( s.h > 2.2 && ! inBeachJungle ? ( 0.10 + sstep( 0.30, 0.70, patch * 0.65 + micro * 0.35 ) * 0.26 ) : 0 ) +
					( s.h > 3 && s.slope > 0.3 ? 0.12 * sstep( 0.25, 0.65, micro ) : 0 )
				) * ( 1 - sstep( 0.72, 1.05, s.slope ) ) * qDensity;

				// Sword-fern probability — the SPECIES IS REMOVED (see the fern branch below):
				// the term stays in the cumulative roll so the thresholds of every species
				// after it, and the shared random stream, are exactly as they were.
				const pFern = (
					( inBeachJungle ? 0.36 * sstep( 0.20, 0.68, micro ) : 0 ) +
					( inCreekBank ? 0.44 * s.fresh : 0 ) +
					( inSwampBank ? 0.34 * s.swamp : 0 ) +
					( s.h > 2.5 && ! isCoastalBeach ? 0.08 + 0.26 * sstep( 0.26, 0.70, patch ) : 0 )
				) * ( 1 - sstep( 0.76, 1.05, s.slope ) ) * qDensity;

				const pSedge = (
					( wetBank > 0.14 && s.h < 3.6 ? 0.30 * wetBank : 0 ) +
					( isCoastalBeach && s.h >= 1.35 && s.h < 4.5 ? 0.28 : 0 ) +
					( s.h > 0.6 && s.slope < 0.9 ? 0.18 * sstep( 0.28, 0.70, micro ) : 0 )
				) * qDensity;

				// Mossy river/creek stones (Image 6!) & rocky headland boulders (Images 3/4/5!)
				const pBoulder = (
					( inCreekBank && s.h < 1.5 && micro > 0.56 ? 0.14 : 0 ) +
					( s.slope > 0.2 && patch > 0.5 ? 0.05 + 0.07 * sstep( 0.3, 0.8, s.slope ) : 0 ) +
					( s.h > 2.5 && s.slope > 0.12 && micro > 0.74 ? 0.035 : 0 ) +
					( s.h > 30 ? 0.03 * sstep( 30, 90, s.h ) : 0 ) +
					( inSwampBank && micro > 0.72 ? 0.045 : 0 )
				) * this.tier.density; // rock: not thinned

				// Mossy fallen logs in swamps, creeks & dense jungle floor
				const pLog = (
					( inSwampBank && patch > 0.60 ? 0.052 : 0 ) +
					( inCreekBank && patch > 0.64 ? 0.028 : 0 ) +
					( inBeachJungle && s.h < 4.5 && patch > 0.70 ? 0.020 : 0 )
				) * qDensity;

				const pCoconut = s.seaDist < 160 && s.h > 1.35 && s.h < 18 && s.slope < 0.28 && s.swamp < 0.1 && patch > 0.54
					? 0.042 * qDensity
					: 0;

				const roll = rand();
				let acc = 0;

				if ( roll < ( acc += pReed ) ) {

					const v = rand() < 0.5 ? 0 : 1;
					const sc = 0.78 + rand() * 0.58;
					this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.22 + rand() * 0.04, 0.14, 0.90 + rand() * 0.14 );
