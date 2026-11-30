// Perf.js — the performance panel and what it drives (my glue, nothing of the game's is edited).
//
//   * A frame-rate read-out (fps · frame ms · render scale), on or off, always over the picture.
//   * Reflections: the water's screen-space reflection march (WaterMaterial `ssr`): the sky and the baked sky map
//     still mirror in the sea; the land, trees and boat no longer do.
//   * Refraction: the water's Snell-bent view ray to the bed (WaterMaterial `refractOn`).
//   * Shadows: the cascaded sun shadow maps (SunShadows `enabled`): off means the maps are not rendered at all
//     and the lighting takes every surface as unshadowed - there to be measured against the read-out above.
//   * Dynamic resolution: the render scale follows the measured frame time between a floor and the quality tier's
//     cap, down in steps when frames run long for a while, back up slowly when there is room. The sharper picture is
//     kept whenever the device can hold the target; a slow one trades pixels, never the world.
//   * Plant detail: one scale on every hand-over distance of the plants' levels of detail (trees and understory,
//     grass, and the kelp and weed under fresh water), and on the kelp's thinning start. Below one the simplified
//     meshes and the cards come nearer; above one the full plants reach farther. The planting radii never move.
//
// Settings persist in localStorage; nothing here needs a reload.

const STORAGE = 'isle-perf';
const DEFAULTS = { fps: true, reflections: true, refraction: true, shadows: true, dynamicRes: true, lodScale: 1 };

export class Perf {

	// app: { engine, waterMaterial, clouds, flora, grass, freshwater, profile } (any may be set later)
	constructor( app ) {

		this.app = app;
		this.s = { ...DEFAULTS };
		this._savedShadows = false; // whether the shadows switch was ever the player's own choice
		try {

			const saved = JSON.parse( window.localStorage.getItem( STORAGE ) || 'null' );
			if ( saved && typeof saved === 'object' ) for ( const k in DEFAULTS ) if ( k in saved ) this.s[ k ] = saved[ k ];
			this._savedShadows = !! ( saved && typeof saved === 'object' && 'shadows' in saved );

		} catch ( e ) { /* ignore */ }
		// frame timing
		this._acc = 0;
		this._n = 0;
		this._fps = 0;
		this._ms = 0;
		this._slow = 0; // s the frame has run long
		this._fast = 0; // s the frame has had room
		this._scale = 1;
		this._cap = 1;
		this._floor = 0.55;
		this._uiScaleText = '';
		this.listeners = [];

		// the read-out, top left under the menu button
		const el = document.createElement( 'div' );
		el.id = 'fps-hud';
		el.setAttribute( 'aria-live', 'off' );
		el.style.cssText = 'position:fixed;top:calc(60px + var(--st, 0px));left:calc(12px + var(--sl, 0px));z-index:54;pointer-events:none;' +
			'font:600 12px/1.25 system-ui,sans-serif;color:#e8f2f8;background:rgba(8,18,28,0.56);border:1px solid rgba(160,200,225,0.3);' +
			'border-radius:8px;padding:5px 8px;font-variant-numeric:tabular-nums;white-space:nowrap;display:none';
		document.body.appendChild( el );
		this.el = el;

	}

	// the live systems, once the island is up
	attach( fields ) {

		Object.assign( this.app, fields );
		// until the player has chosen for himself, the shadows switch follows the island as built (the light
		// quality tier is built without sun shadows; the others with them)
		if ( fields.shadows && ! this._savedShadows ) this.s.shadows = fields.shadows.enabled;
		this.applyAll();

	}

	save() {

		try { window.localStorage.setItem( STORAGE, JSON.stringify( this.s ) ); } catch ( e ) { /* ignore */ }

	}

	set( key, value ) {

		if ( this.s[ key ] === value ) return;
		this.s[ key ] = value;
		this.save();
		this.apply( key );
		for ( const l of this.listeners ) l( key, value );

	}

	toggle( key ) {

		this.set( key, ! this.s[ key ] );

	}

	applyAll() {

		for ( const k in DEFAULTS ) this.apply( k );

	}

	apply( key ) {

		const a = this.app, s = this.s;
		switch ( key ) {

			case 'fps':
				this.el.style.display = s.fps ? '' : 'none';
				break;
			case 'reflections':
				if ( a.waterMaterial ) a.waterMaterial.uniforms.ssr.value = s.reflections ? 1 : 0;
				break;
			case 'refraction':
				if ( a.waterMaterial ) a.waterMaterial.uniforms.refractOn.value = s.refraction ? 1 : 0;
				break;
			case 'shadows':
				// SunShadows.enabled is the whole switch: update() returns no cascades to render and sets the
				// lighting's shadow factor to 1 (unshadowed) in the same flag, so off costs no shadow pass at all
				if ( a.shadows ) a.shadows.enabled = s.shadows;
				break;
			case 'dynamicRes':
				this._slow = this._fast = 0;
				if ( ! s.dynamicRes ) this._setScale( this._cap ); // back to the tier's own resolution
				break;
			case 'lodScale':
				if ( a.lod ) for ( const l of a.lod ) l.scale = s.lodScale;
				if ( a.flora && a.flora.relayout ) a.flora.relayout();
				if ( a.grass && a.grass.relayout ) a.grass.relayout();
				if ( a.freshwater && a.freshwater.growth && a.freshwater.growth.relayout ) a.freshwater.growth.relayout();
				break;

		}

	}

	// the tier's render scale (its cap for the dynamic resolution); called whenever the quality changes
	setCap( scale ) {

		this._cap = scale;
		this._floor = Math.min( 0.55, scale );
		this._setScale( Math.min( this._scale || scale, scale ) );
		if ( ! this.s.dynamicRes ) this._setScale( scale );

	}

	_setScale( v ) {

		v = Math.round( Math.max( this._floor, Math.min( this._cap, v ) ) * 100 ) / 100;
		if ( v === this._scale && this._applied ) return;
		this._scale = v;
		this._applied = true;
		const a = this.app;
		if ( a.engine ) a.engine.setRenderScale( v );
		if ( a.clouds ) a.clouds.resolutionScale = v;

	}

	get scale() {

		return this._scale;

	}

	// every frame, with the frame's dt (s)
	update( dt ) {

		if ( ! ( dt > 0 ) || dt > 0.5 ) return;
		this._acc += dt;
		this._n ++;
		if ( this._acc >= 0.5 ) {

			this._ms = ( this._acc / this._n ) * 1000;
			this._fps = this._n / this._acc;
			this._acc = 0;
			this._n = 0;
			if ( this.s.fps ) {

				const t = `${ Math.round( this._fps ) } fps · ${ this._ms.toFixed( 1 ) } ms · ${ Math.round( this._scale * 100 ) }%`;
				if ( t !== this._text ) { this._text = t; this.el.textContent = t; }

			}

		}
		if ( ! this.s.dynamicRes || ! this.app.engine ) return;
		// Long frames for a while: a step down. Room for a while: a small step up. (Measured against the frame
		// time of a 60 Hz display, so a 120 Hz device that holds 90 is never scaled down.)
		const target = 1 / 60;
		if ( dt > target * 1.3 ) { this._slow += dt; this._fast = 0; } else if ( dt < target * 1.05 ) { this._fast += dt; this._slow = 0; } else { this._slow = Math.max( 0, this._slow - dt * 0.5 ); }
		if ( this._slow > 1.0 && this._scale > this._floor ) {

			this._setScale( this._scale - 0.1 );
			this._slow = 0;
			this._fast = 0;

		} else if ( this._fast > 4.0 && this._scale < this._cap ) {

			this._setScale( this._scale + 0.05 );
			this._fast = 0;

		}

	}

	// ---- the menu section (the same visual language as the Quality buttons)
	buildUI( host ) {

		const el = ( html ) => {

			const t = document.createElement( 'template' );
			t.innerHTML = html.trim();
			return t.content.firstElementChild;

		};
		const root = el( `<div>
			<div class="hud-group-label" style="margin-top:13px">Performance</div>
			<div class="hud-quality">
				<button data-perf="reflections" title="Screen-space reflections of the land, trees and boat in the water (the sky always reflects)">Reflections</button>
				<button data-perf="refraction" title="The bent view through the water to the bed">Refraction</button>
				<button data-perf="shadows" title="The cascaded sun shadow maps: off stops rendering them entirely, so the FPS counter shows what they cost">Shadows</button>
			</div>
			<div class="hud-quality" style="margin-top:5px">
				<button data-perf="fps" title="Frame rate, frame time and render scale">FPS counter</button>
				<button data-perf="dynamicRes" title="Lower the render resolution while frames run long, raise it back when there is room">Auto resolution</button>
			</div>
			<div class="hud-slider">
				<label><span>Plant detail distance</span><span class="hud-val" data-perf-val="lodScale"></span></label>
				<input type="range" min="0.5" max="1.6" step="0.05" data-perf-range="lodScale" aria-label="Plant detail distance">
			</div>
			<div class="hud-note">Trees, grass and kelp are drawn in three levels: the full plant near you, a simplified one in the middle distance, a flat card far off. This scales where each level takes over.</div>
		</div>` );
		host.appendChild( root );
		const buttons = root.querySelectorAll( '[data-perf]' );
		const range = root.querySelector( '[data-perf-range]' );
		const val = root.querySelector( '[data-perf-val]' );
		const sync = () => {

			buttons.forEach( ( b ) => b.classList.toggle( 'on', !! this.s[ b.dataset.perf ] ) );
			range.value = String( this.s.lodScale );
			val.textContent = Math.round( this.s.lodScale * 100 ) + '%';

		};
		buttons.forEach( ( b ) => b.addEventListener( 'click', () => { this.toggle( b.dataset.perf ); sync(); } ) );
		range.addEventListener( 'input', () => { this.set( 'lodScale', parseFloat( range.value ) ); sync(); } );
		this.listeners.push( sync );
		sync();
		return root;

	}

}
