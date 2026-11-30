			if ( c.dist >= distStart && c.cell.dist ) take( c, this.distLayer, c.cell.dist );

		}

		// Pass 2: written sector by sector round the eye, so what one view sees lies together in the buffer and
		// the rest of the meadow (behind the eye, off to the sides) is simply not drawn.
		const order = sectorOrder( active, vx - d.offsetX, vz - d.offsetZ, GRASS_CELL );
		this.cellSet.begin( active.length );
		for ( const c of active ) {

			const b = this._cellBounds( c.cell );
			this.cellSet.set( c.idx, c.bx + b[ 0 ], b[ 1 ], c.bz + b[ 2 ], c.bx + b[ 3 ], b[ 4 ], c.bz + b[ 5 ] );

		}

		for ( const c of order ) {

			const jobs = c.jobs;
			for ( let j = 0; j < jobs.length; j += 2 ) {

				const layer = jobs[ j ], src = jobs[ j + 1 ], count = src.length / GRASS_REC;
				const dst = layer.data, base = layer.w * GRASS_REC;
				dst.set( src, base );
				for ( let i = base, e = base + src.length; i < e; i += GRASS_REC ) {

					dst[ i ] += c.bx;
					dst[ i + 2 ] += c.bz;

				}

				layer.spans.push( c.idx, layer.w, count );
				layer.w += count;

			}

			c.jobs = null;

		}

		this._upload( this.nearLayer );
		this._upload( this.farLayer );
		this._upload( this.distLayer );

	}

	// the performance panel moved the hand-over distances: lay the levels out again
	relayout() {

		this._dirty = true;

	}

	warm( cameraPos, budgetMs = 110 ) {

		this.update( 0, { position: cameraPos }, false, budgetMs );

	}

	update( dt, camera, shifting = false, budgetMs = 1.6 ) {

		const U = this.params.fields;
		U.camPos.value.copy( camera.position );
		const wd = G.windDir.value;
		const ws = G.windSpeed.value;
		U.windDir.value.copy( wd );
		U.windAmt.value = Math.min( 1.35, ws / 11 );
		U.time.value = G.time.value;
		const gustSpd = 0.72 * ws + 1.6;
		this._gust.x = ( this._gust.x + wd.x * gustSpd * dt ) % 10000;
		this._gust.y = ( this._gust.y + wd.y * gustSpd * dt ) % 10000;
		U.gustOffset.value.copy( this._gust );
		U.worldOffset.value.set( this.data.offsetX, this.data.offsetZ );

		if ( shifting ) return;

		const groundH = Math.max( 0, this.data.heightAt( camera.position.x, camera.position.z ) );
		if ( camera.position.y - groundH > this.tier.farRadius + 30 ) {

			this.nearLayer.mesh.visible = false;
			this.farLayer.mesh.visible = false;
			return;

		}

		const d = this.data, t = this.tier;
		const vx = camera.position.x + d.offsetX;
		const vz = camera.position.z + d.offsetZ;
		const ccx = Math.floor( vx / GRASS_CELL );
		const ccz = Math.floor( vz / GRASS_CELL );
		const offsetMoved = d.offsetX !== this._ox || d.offsetZ !== this._oz;

		if ( ccx !== this._ccx || ccz !== this._ccz || offsetMoved ) {

			this._ccx = ccx;
			this._ccz = ccz;
			this._ox = d.offsetX;
			this._oz = d.offsetZ;
			this._dirty = true;

			const n = Math.ceil( ( t.farRadius + GRASS_CELL ) / GRASS_CELL );
			this.queue.length = 0;
			for ( let dz = - n; dz <= n; dz ++ ) {

				for ( let dx = - n; dx <= n; dx ++ ) {

					if ( Math.hypot( dx, dz ) * GRASS_CELL > t.farRadius + GRASS_CELL ) continue;
					const key = ( ccx + dx ) + ',' + ( ccz + dz );
					if ( ! this.cells.has( key ) ) this.queue.push( [ ccx + dx, ccz + dz, dx * dx + dz * dz ] );

				}

			}
			this.queue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );

			if ( this.cells.size > 1100 ) {

				for ( const key of this.cells.keys() ) {

					const [ x, z ] = key.split( ',' ).map( Number );
					if ( Math.abs( x - ccx ) > n + 5 || Math.abs( z - ccz ) > n + 5 ) this.cells.delete( key );

				}

			}

		}

		const t0 = performance.now();
		while ( this.queue.length && performance.now() - t0 < budgetMs ) {

			const [ cx, cz ] = this.queue.shift();
			const cell = this._generateCell( cx, cz );
			if ( cell ) {

				this.cells.set( cx + ',' + cz, cell );
				if ( ! cell.empty ) this._dirty = true;

			}

		}

		this._tick = ( this._tick + 1 ) & 3;
		if ( this._dirty && ( ! this.queue.length || this._tick === 1 || offsetMoved ) ) {

			this._rebuild( vx, vz );

		} else {

			this.nearLayer.mesh.visible = this.nearLayer.n > 0;
			this.farLayer.mesh.visible = this.farLayer.n > 0;
			this.distLayer.mesh.visible = this.distLayer.n > 0;

		}

	}

}
