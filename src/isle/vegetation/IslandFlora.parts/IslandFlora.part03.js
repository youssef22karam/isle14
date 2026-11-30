					this._pushRec( out[ 'reed' + v ], rx, s.h - 0.04, rz, sc * ( 0.88 + rand() * 0.24 ), sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pKnees ) ) {

					const v = rand() < 0.5 ? 0 : 1;
					const sc = 0.70 + rand() * 0.55;
					this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.10, 0.08, 0.92 );
					this._pushRec( out[ 'knees' + v ], rx, s.h - 0.05, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pCalamites ) ) {

					const v = rand() < 0.5 ? 0 : 1;
					const sc = 0.78 + rand() * 0.55;
					this._euler.set( ( rand() - 0.5 ) * 0.06, rand() * TAU, ( rand() - 0.5 ) * 0.06 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.24 + rand() * 0.04, 0.14, 0.90 + rand() * 0.14 );
					this._pushRec( out[ 'calamites' + v ], rx, s.h - 0.06, rz, sc * ( 0.88 + rand() * 0.25 ), sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pShrub ) ) {

					const v = ( rand() * 3 ) | 0;
					const sc = 0.62 + rand() * 0.82;
					this._euler.set( ( rand() - 0.5 ) * 0.1, rand() * TAU, ( rand() - 0.5 ) * 0.1 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.24 + rand() * 0.06, 0.14 + rand() * 0.10 + ( inSwampBank ? 0.1 : 0 ), ( 0.84 + rand() * 0.20 ) * ( inSwampBank ? 0.66 : 1 ) );
					this._pushRec( out[ 'shrub' + v ], rx, s.h - 0.10, rz, sc * ( 0.86 + rand() * 0.28 ), sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pFern ) ) {

					const v = ( rand() * 3 ) | 0;
					const sc = 0.66 + rand() * 0.62;
					this._euler.set( ( rand() - 0.5 ) * 0.1, rand() * TAU, ( rand() - 0.5 ) * 0.1 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.25 + rand() * 0.04, inSwampBank ? 0.24 : 0.14, ( 0.88 + rand() * 0.18 ) * ( inSwampBank ? 0.66 : 1 ) );
					// REMOVED SPECIES (sword fern — nino's order, 2026-11-30): the fern's
					// builder, layers and imposters are gone and NOTHING is planted here.
					// The selection above is deliberately kept draw-for-draw: this cell's
					// random stream is shared by every species in it, so consuming exactly
					// the draws the fern used to take is what keeps every other species'
					// placement — and its generated count — bit-identical.
					const discardedScaleX = sc * ( 0.88 + rand() * 0.24 );
					void v; void tc; void discardedScaleX;
					any = true;

				} else if ( roll < ( acc += pSedge ) ) {

					const v = rand() < 0.5 ? 0 : 1;
					const sc = 0.68 + rand() * 0.56;
					this._euler.set( ( rand() - 0.5 ) * 0.08, rand() * TAU, ( rand() - 0.5 ) * 0.08 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( isCoastalBeach ? 0.16 + rand() * 0.05 : 0.23 + rand() * 0.04, 0.14, 0.90 + rand() * 0.14 );
					this._pushRec( out[ 'sedge' + v ], rx, s.h - 0.04, rz, sc * ( 0.85 + rand() * 0.30 ), sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pBoulder ) ) {

					const v = ( rand() * 3 ) | 0;
					const sc = inCreekBank ? 0.42 + rand() * 0.68 : ( rand() < 0.22 ? 1.6 + rand() * 2.0 : 0.6 + rand() * 1.1 ) * ( 1 + sstep( 0.3, 0.8, s.slope ) * 0.5 );
					this._euler.set( ( rand() - 0.5 ) * 0.22, rand() * TAU, ( rand() - 0.5 ) * 0.22 );
					this._quat.setFromEuler( this._euler );
					const tc = rand() < 0.78 ? this._tint( 0.31, 0.28 + rand() * 0.1, 0.8 + rand() * 0.16 ) : this._tint( 0.12, 0.05, 0.86 + rand() * 0.18 );
					this._pushRec( out[ 'boulder' + v ], rx, s.h - 0.12 - s.slope * sc * 0.45, rz, sc * 0.82, sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pLog ) ) {

					const v = rand() < 0.5 ? 0 : 1;
					const sc = 0.72 + rand() * 0.58;
					this._euler.set( ( rand() - 0.5 ) * 0.12, rand() * TAU, ( rand() - 0.5 ) * 0.12 );
					this._quat.setFromEuler( this._euler );
					const tc = this._tint( 0.15, 0.08, 0.88 + rand() * 0.16 );
					this._pushRec( out[ 'log' + v ], rx, s.h - 0.05, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				} else if ( roll < ( acc += pCoconut ) ) {

					const sc = 0.85 + rand() * 0.38;
					this._euler.set( ( rand() - 0.5 ) * 0.6, rand() * TAU, ( rand() - 0.5 ) * 0.6 );
					this._quat.setFromEuler( this._euler );
					const greenNut = rand() < 0.32;
					const tc = this._color.setRGB( greenNut ? 0.30 : 0.38, greenNut ? 0.42 : 0.27, greenNut ? 0.14 : 0.15, SRGBColorSpace );
					this._pushRec( out.coconut0, rx, s.h - 0.02, rz, sc, sc, this._quat, tc.r, tc.g, tc.b );
					any = true;

				}

			}

		}

		if ( ! any ) return { empty: true };
		const packed = { empty: false };
		for ( const k in out ) packed[ k ] = out[ k ].length ? new Float32Array( out[ k ] ) : null;
		return packed;

	}

	// ---- which block of instances goes in which layer, and where in its buffer (see CellCull.js)

	_resetLayers( keys ) {

		for ( const k of keys ) {

			const l = this.layers[ k ];
			l.n = 0;
			l.w = 0;
			l.tailN = 0;
			l.spans.length = 0;
			l.tailSpans.length = 0;

		}

	}

	// Pass 1, nearest cell first as it always was: a block goes to a layer while the layer has room for it.
	// Only counted here; where it lies in the buffer is decided once every block has its layer.
	_take( c, layer, src ) {

		if ( ! src || ! layer ) return true;
		const count = src.length / FLORA_RECORD;
		if ( layer.n + count > layer.capacity ) return false;
		layer.n += count;
		c.jobs.push( layer, src );
		return true;

	}

	_copy( layer, at, src, bx, bz ) {

		const dst = layer.data, base = at * FLORA_RECORD;
		dst.set( src, base );
		for ( let i = base, e = base + src.length; i < e; i += FLORA_RECORD ) {

			dst[ i ] += bx;
			dst[ i + 2 ] += bz;

		}

	}

	// The box that holds everything growing in a cell (x, z from the cell's corner): each instance as a sphere
	// of its geometry's reach at its own scale, so no card, lean or gust can carry a leaf outside it.
	_cellBounds( cell ) {

		if ( cell.bb ) return cell.bb;
		let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = - Infinity, y1 = - Infinity, z1 = - Infinity;
		for ( const k in cell ) {

			const a = cell[ k ];
			if ( ! ( a instanceof Float32Array ) ) continue;
			const reach = this.reach[ k ] || 30;
			for ( let i = 0; i < a.length; i += FLORA_RECORD ) {

				const r = reach * Math.max( a[ i + 3 ], a[ i + 11 ] ) + 0.25;
				const x = a[ i ], y = a[ i + 1 ], z = a[ i + 2 ];
				if ( x - r < x0 ) x0 = x - r;
				if ( x + r > x1 ) x1 = x + r;
				if ( y - r < y0 ) y0 = y - r;
				if ( y + r > y1 ) y1 = y + r;
				if ( z - r < z0 ) z0 = z - r;
				if ( z + r > z1 ) z1 = z + r;

			}

		}

		return ( cell.bb = [ x0, y0, z0, x1, y1, z1 ] );

	}

	// Pass 2: the blocks are written sector by sector round the eye, so what one view sees lies together in
	// every buffer. A near layer that casts shadows is copied to the end of its far twin's buffer as well:
	// those are the instances the twin draws, at its own low detail, into the far shadow cascade.
	_writeCells( list, set, cellSize, eyeX, eyeZ ) {

		const order = sectorOrder( list, eyeX, eyeZ, cellSize );
		set.begin( list.length );
		for ( const c of list ) {

			const b = this._cellBounds( c.cell );
			set.set( c.idx, c.bx + b[ 0 ], b[ 1 ], c.bz + b[ 2 ], c.bx + b[ 3 ], b[ 4 ], c.bz + b[ 5 ] );

		}

		for ( const c of order ) {

			const jobs = c.jobs;
			for ( let j = 0; j < jobs.length; j += 2 ) {

				const layer = jobs[ j ], src = jobs[ j + 1 ], count = src.length / FLORA_RECORD;
				this._copy( layer, layer.w, src, c.bx, c.bz );
				layer.spans.push( c.idx, layer.w, count );
				layer.w += count;
				const twin = layer.twin;
				if ( twin && twin.n + twin.tailN + count <= twin.room ) {

					const at = twin.n + twin.tailN;
					this._copy( twin, at, src, c.bx, c.bz );
					twin.tailSpans.push( c.idx, at, count );
					twin.tailN += count;

				}

			}

			c.jobs = null;

		}

	}

	_uploadLayer( layer ) {

		const total = layer.n + layer.tailN;
		layer.allSpans = layer.tailN ? layer.spans.concat( layer.tailSpans ) : layer.spans;
		layer.geometry.instanceCount = layer.n;
		layer.mesh.visible = total > 0;
		if ( total === 0 ) return;
		if ( Array.isArray( layer.buffer.updateRanges ) ) {

			layer.buffer.updateRanges.length = 0;
			layer.buffer.updateRanges.push( { start: 0, count: total * FLORA_RECORD } );

		}
		layer.buffer.needsUpdate = true;

	}

	// What of a layer one pass draws (called for every pass, with that pass's camera): the runs of instances
	// whose cells reach into the camera's frustum. In the shadow passes a caster with a far twin is drawn in full
	// detail in the near cascades and by its twin in the last one.
	_runs( layer, camera ) {

		if ( ! camera || ! camera.projectionMatrix || ! camera.matrixWorldInverse ) return null; // no view to cull by: drawn whole
		let spans = layer.spans;
		if ( camera.isShadowCamera ) {

			const farCascade = camera.cascadeCount > 1 && camera.cascadeIndex === camera.cascadeCount - 1;
			if ( layer.lodOf ) {

				// the mid level: in the last cascade its own instances and the near ones it stands in for
				if ( ! farCascade ) return NO_RUNS;
				spans = layer.allSpans;

			} else if ( layer.twin && farCascade ) return NO_RUNS;

		}

		if ( ! spans.length ) return NO_RUNS;
		// While the island loads every layer is drawn once in full, whatever the view: its pipeline is then compiled
		// behind the loading screen (as it always was) and not when the plant first comes into sight.
		if ( CullState.drawWhole ) {

			const whole = layer.whole || ( layer.whole = [ 0, 0 ] );
			whole[ 0 ] = spans[ 1 ];
			whole[ 1 ] = spans[ spans.length - 2 ] + spans[ spans.length - 1 ] - spans[ 1 ];
			return whole;

		}

		const view = this.cull.view( camera );
		return visibleRuns( spans, layer.cells, view, layer.runs[ view.slot ] || ( layer.runs[ view.slot ] = [] ), layer.gap );

	}

	_activeCells( cells, cellSize, radius, ccx, ccz, vx, vz ) {

		const d = this.data;
		const n = Math.ceil( ( radius + cellSize ) / cellSize );
		const list = [];
		for ( let dz = - n; dz <= n; dz ++ ) {

			for ( let dx = - n; dx <= n; dx ++ ) {

				const cx = ccx + dx, cz = ccz + dz;
				const cell = cells.get( cx + ',' + cz );
				if ( ! cell || cell.empty ) continue;
				const dist = Math.hypot( ( cx + 0.5 ) * cellSize - vx, ( cz + 0.5 ) * cellSize - vz );
				if ( dist > radius + cellSize * 0.75 ) continue;
				const bx = cx * cellSize - d.offsetX, bz = cz * cellSize - d.offsetZ;
				list.push( { cell, dist, bx, bz, mx: bx + cellSize * 0.5, mz: bz + cellSize * 0.5, jobs: [] } );

			}

		}

		return list.sort( ( a, b ) => a.dist - b.dist );

	}

	// The hand-over distances of a cell set now (the tier's, scaled by the performance panel), and the draw
	// parameters that tell each layer's shader where its bands lie.
	_bands( group ) {

		const t = this.tier, k = Math.max( 0.35, FloraLOD.scale );
		const macro = group === 'macro';
		const nearX = ( macro ? t.nearTree : t.nearUnder ) * k;
		const midX = ( macro ? t.midTree : t.midUnder ) * k;
		const bN = macro ? BAND_TREE : BAND_UNDER, bI = macro ? BAND_IMP : BAND_UNDER_IMP;
		// pad: how far the eye may move before the levels are laid out again (update()); an instance is given to
		// every level it could need within that walk, and the shader's bands pick the one shown at each step
		return { nA: nearX - bN, nB: nearX, mA: midX - bI, mB: midX, group, pad: macro ? RELAYOUT_MACRO + 2 : RELAYOUT_MICRO + 2 };

	}

	_applyBands( keys, b ) {

		for ( const k of keys ) {

			const l = this.layers[ k ], lod = l.lod, p = l.mesh.drawParams;
			if ( ! lod ) continue;
			const out = lod.hasImp || lod.level === 0 ? true : false;
			if ( lod.level === 0 ) { p[ 1 ] = NO_IN[ 0 ]; p[ 2 ] = NO_IN[ 1 ]; p[ 3 ] = b.nA; p[ 4 ] = b.nB; }
			else if ( lod.level === 1 ) { p[ 1 ] = b.nA; p[ 2 ] = b.nB; p[ 3 ] = out ? b.mA : NO_OUT[ 0 ]; p[ 4 ] = out ? b.mB : NO_OUT[ 1 ]; }
			else { p[ 1 ] = b.mA; p[ 2 ] = b.mB; p[ 3 ] = NO_OUT[ 0 ]; p[ 4 ] = NO_OUT[ 1 ]; }
			p[ 0 ] = lod.level;

		}

	}

	// A cell's instances of one plant, each to the level its own distance from the eye asks for (both levels in a
	// hand-over band). A cell wholly inside one level goes as it is; only the cells a band crosses are split.
	_putChain( chain, src, c, cellSize, ex, ez, b ) {

		if ( ! src || ! chain ) return;
		const near = chain.near, mid = chain.mid, imp = chain.imp;
		const P = b.pad;
		const mA = imp ? b.mA : Infinity, mB = imp ? b.mB : Infinity;
		const nA = b.nA - P, nB = b.nB + P, mAp = mA - P, mBp = mB + P;
		const h = cellSize * 0.7072;
		const lo = c.dist - h, hi = c.dist + h;
		const place = ( part, level ) => {

			if ( ! part ) return;
			if ( level <= 0 && this._take( c, near, part ) ) return;
			if ( level <= 1 && this._take( c, mid, part ) ) return;
			if ( imp ) this._take( c, imp, part );

		};
		if ( hi < nA ) return place( src, 0 );
		if ( lo >= nB && hi < mAp ) return place( src, 1 );
		if ( lo >= mBp ) return place( src, 2 );
		const N = [], Mi = [], I = [];
		for ( let i = 0; i < src.length; i += FLORA_RECORD ) {

			const d = Math.hypot( src[ i ] - ex, src[ i + 2 ] - ez );
			const toNear = d < nB, toMid = d >= nA && d < mBp, toImp = d >= mAp;
			for ( let j = 0; j < FLORA_RECORD; j ++ ) {

				const f = src[ i + j ];
				if ( toNear ) N.push( f );
				if ( toMid ) Mi.push( f );
				if ( toImp ) I.push( f );

			}

		}
		if ( N.length ) place( new Float32Array( N ), 0 );
		if ( Mi.length ) place( new Float32Array( Mi ), 1 );
		if ( I.length ) place( new Float32Array( I ), 2 );

	}

	_rebuildMacro( vx, vz ) {

		this._macroDirty = false;
		const d = this.data, t = this.tier, L = this.layers;
		const macroKeys = this.macroKeys;
		this._resetLayers( macroKeys );
		const near = this._activeCells( this.macroCells, MACRO_CELL, t.macroRadius, this._macroCX, this._macroCZ, vx, vz );
		const b = this._bands( 'macro' );
		this._applyBands( macroKeys, b );
		const C = this.chainOf;

		for ( const c of near ) {

			const ex = vx - d.offsetX - c.bx, ez = vz - d.offsetZ - c.bz;
			for ( let i = 0; i < 4; i ++ ) this._putChain( C[ 'palm' + i ], c.cell[ 'palm' + i ], c, MACRO_CELL, ex, ez, b );
			for ( let i = 0; i < 3; i ++ ) {

				this._putChain( C[ 'tf' + i ], c.cell[ 'tf' + i ], c, MACRO_CELL, ex, ez, b );
				this._putChain( C[ 'bl' + i ], c.cell[ 'bl' + i ], c, MACRO_CELL, ex, ez, b );
				this._putChain( C[ 'ban' + i ], c.cell[ 'ban' + i ], c, MACRO_CELL, ex, ez, b );
				this._putChain( C[ 'mg' + i ], c.cell[ 'mg' + i ], c, MACRO_CELL, ex, ez, b );
				this._putChain( C[ 'cyp' + i ], c.cell[ 'cyp' + i ], c, MACRO_CELL, ex, ez, b );

			}
			for ( let i = 0; i < 2; i ++ ) {

				this._putChain( C[ 'snag' + i ], c.cell[ 'snag' + i ], c, MACRO_CELL, ex, ez, b );
				if ( c.dist < b.nB ) this._take( c, L[ 'mossNear' + i ], c.cell[ 'moss' + i ] );

			}

		}
		this._writeCells( near, this.macroSet, MACRO_CELL, vx - d.offsetX, vz - d.offsetZ );
		for ( const k of macroKeys ) this._uploadLayer( L[ k ] );
		this._macroLX = vx; this._macroLZ = vz;

	}

	_rebuildMicro( vx, vz ) {

		this._microDirty = false;
		const d = this.data, t = this.tier, L = this.layers;
		const microKeys = this.microKeys;
		this._resetLayers( microKeys );
		const near = this._activeCells( this.microCells, MICRO_CELL, t.microRadius, this._microCX, this._microCZ, vx, vz );
		const b = this._bands( 'micro' );
		this._applyBands( microKeys, b );
		const C = this.chainOf;

		for ( const c of near ) {

			const ex = vx - d.offsetX - c.bx, ez = vz - d.offsetZ - c.bz;
			for ( let i = 0; i < 3; i ++ ) {

				this._putChain( C[ 'shrub' + i ], c.cell[ 'shrub' + i ], c, MICRO_CELL, ex, ez, b );
				// Sword fern REMOVED (nino's order, 2026-11-30): no chain is registered and no
				// generated cell carries a 'fern' key, so this guarded call always returns at
				// _putChain's first line. It is kept only so tools/test-cull-flora.mjs — whose
				// mock roster models the generic chain machinery, not the live species list —
				// still runs unmodified. It can never route a single instance.
				this._putChain( C[ 'fern' + i ], c.cell[ 'fern' + i ], c, MICRO_CELL, ex, ez, b );
				this._putChain( C[ 'boulder' + i ], c.cell[ 'boulder' + i ], c, MICRO_CELL, ex, ez, b );

			}
			for ( let i = 0; i < 2; i ++ ) {

				this._putChain( C[ 'sedge' + i ], c.cell[ 'sedge' + i ], c, MICRO_CELL, ex, ez, b );
				this._putChain( C[ 'reed' + i ], c.cell[ 'reed' + i ], c, MICRO_CELL, ex, ez, b );
				this._putChain( C[ 'lily' + i ], c.cell[ 'lily' + i ], c, MICRO_CELL, ex, ez, b );
				this._take( c, L[ 'calamites' + i ], c.cell[ 'calamites' + i ] );
				this._take( c, L[ 'knees' + i ], c.cell[ 'knees' + i ] );
				this._take( c, L[ 'log' + i ], c.cell[ 'log' + i ] );

			}
			this._take( c, L.coconut0, c.cell.coconut0 );

		}
		this._writeCells( near, this.microSet, MICRO_CELL, vx - d.offsetX, vz - d.offsetZ );
		for ( const k of microKeys ) this._uploadLayer( L[ k ] );
		this._microLX = vx; this._microLZ = vz;

	}

	// the performance panel moved the hand-over distances: lay the levels out again
	relayout() {

		this._macroDirty = true;
		this._microDirty = true;

	}

	warm( cameraPos, budgetMs = 130 ) {

		const fakeCam = { position: cameraPos, matrixWorld: { elements: [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] } };
		this.update( 0, fakeCam, false, budgetMs );

	}

	update( dt, camera, shifting = false, budgetMs = 2.0 ) {

		const U = this.params.fields;
		U.camPos.value.copy( camera.position );
		if ( camera.matrixWorld && camera.matrixWorld.elements ) {

			const m = camera.matrixWorld.elements;
			U.camRight.value.set( m[ 0 ], m[ 1 ], m[ 2 ] ).normalize();
			U.camUp.value.set( m[ 4 ], m[ 5 ], m[ 6 ] ).normalize();

		}
		const wd = G.windDir.value;
		const ws = G.windSpeed.value;
		U.windDir.value.copy( wd );
		U.windAmt.value = Math.min( 1.4, ws / 12 );
		U.time.value = G.time.value;
		const gustSpd = 0.7 * ws + 1.5;
		this._gust.x = ( this._gust.x + wd.x * gustSpd * dt ) % 10000;
		this._gust.y = ( this._gust.y + wd.y * gustSpd * dt ) % 10000;
		U.gustOffset.value.copy( this._gust );
		U.worldOffset.value.set( this.data.offsetX, this.data.offsetZ );

		if ( shifting ) return;

		const d = this.data, t = this.tier;
		const vx = camera.position.x + d.offsetX;
		const vz = camera.position.z + d.offsetZ;
		const offsetMoved = d.offsetX !== this._ox || d.offsetZ !== this._oz;
		if ( offsetMoved ) {

			this._ox = d.offsetX;
			this._oz = d.offsetZ;
			this._macroDirty = true;
			this._microDirty = true;

		}

		// Queue macro cells
		const mcx = Math.floor( vx / MACRO_CELL ), mcz = Math.floor( vz / MACRO_CELL );
		if ( mcx !== this._macroCX || mcz !== this._macroCZ ) {

			this._macroCX = mcx;
			this._macroCZ = mcz;
			this._macroDirty = true;
			const n = Math.ceil( ( t.macroRadius + MACRO_CELL ) / MACRO_CELL );
			this.macroQueue.length = 0;
			for ( let dz = - n; dz <= n; dz ++ ) {

				for ( let dx = - n; dx <= n; dx ++ ) {

					if ( Math.hypot( dx, dz ) * MACRO_CELL > t.macroRadius + MACRO_CELL ) continue;
					const key = ( mcx + dx ) + ',' + ( mcz + dz );
					if ( ! this.macroCells.has( key ) ) this.macroQueue.push( [ mcx + dx, mcz + dz, dx * dx + dz * dz ] );

				}

			}
			this.macroQueue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
			if ( this.macroCells.size > 1400 ) {

				for ( const key of this.macroCells.keys() ) {

					const [ x, z ] = key.split( ',' ).map( Number );
					if ( Math.abs( x - mcx ) > n + 6 || Math.abs( z - mcz ) > n + 6 ) this.macroCells.delete( key );

				}

			}

		}

		// Queue micro cells
		const ucx = Math.floor( vx / MICRO_CELL ), ucz = Math.floor( vz / MICRO_CELL );
		if ( ucx !== this._microCX || ucz !== this._microCZ ) {

			this._microCX = ucx;
			this._microCZ = ucz;
			this._microDirty = true;
			const n = Math.ceil( ( t.microRadius + MICRO_CELL ) / MICRO_CELL );
			this.microQueue.length = 0;
			for ( let dz = - n; dz <= n; dz ++ ) {

				for ( let dx = - n; dx <= n; dx ++ ) {

					if ( Math.hypot( dx, dz ) * MICRO_CELL > t.microRadius + MICRO_CELL ) continue;
					const key = ( ucx + dx ) + ',' + ( ucz + dz );
					if ( ! this.microCells.has( key ) ) this.microQueue.push( [ ucx + dx, ucz + dz, dx * dx + dz * dz ] );

				}

			}
			this.microQueue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
			if ( this.microCells.size > 900 ) {

				for ( const key of this.microCells.keys() ) {

					const [ x, z ] = key.split( ',' ).map( Number );
					if ( Math.abs( x - ucx ) > n + 6 || Math.abs( z - ucz ) > n + 6 ) this.microCells.delete( key );

				}

			}

		}

		const t0 = performance.now();
		while ( ( this.macroQueue.length || this.microQueue.length ) && performance.now() - t0 < budgetMs ) {

			if ( this.microQueue.length ) {

				const [ cx, cz ] = this.microQueue.shift();
				const cell = this._generateMicroCell( cx, cz );
				this.microCells.set( cx + ',' + cz, cell );
				if ( ! cell.empty ) this._microDirty = true;

			}
			if ( this.macroQueue.length && performance.now() - t0 < budgetMs ) {

				const [ cx, cz ] = this.macroQueue.shift();
				const cell = this._generateMacroCell( cx, cz );
				this.macroCells.set( cx + ',' + cz, cell );
				if ( ! cell.empty ) this._macroDirty = true;

			}

		}

		this._tick = ( this._tick + 1 ) & 3;
		// the eye has walked far enough that some plant's level may have changed: lay them out again
		if ( ! this._macroDirty && Math.hypot( vx - this._macroLX, vz - this._macroLZ ) > RELAYOUT_MACRO ) this._macroDirty = true;
		if ( ! this._microDirty && Math.hypot( vx - this._microLX, vz - this._microLZ ) > RELAYOUT_MICRO ) this._microDirty = true;
		if ( this._macroDirty && ( ! this.macroQueue.length || this._tick === 0 || offsetMoved ) ) this._rebuildMacro( vx, vz );
		if ( this._microDirty && ( ! this.microQueue.length || this._tick === 2 || offsetMoved ) ) this._rebuildMicro( vx, vz );

	}

}
