import { ShaderModule, UniformBlock } from '../engine/gpu/Shader.js';
import { FullscreenPass } from '../engine/render/FullscreenPass.js';
import { ComputeKernel } from '../engine/gpu/Compute.js';
import { Texture } from '../engine/gpu/Texture.js';
import { SCENE_FORMATS, DEPTH_FORMAT } from '../engine/render/SceneRenderer.js';
import { commonModule } from '../engine/render/wgsl/common.js';
import { Vector3, MathUtils } from '../engine/math/index.js';
import { SUN_ANGULAR_RADIUS } from './Atmosphere.js';

// Sky radiance: atmosphere (sky view LUT) + sun disk, stars, moon and moonlit sky, composited with
// the clouds.
//
// WGSL module (`sky.module`, prefix `sky`; built on first use, after `sky.clouds` is set):
//   uniform var skyParams: SkyParams (sunDiskIntensity, starIntensity, moonDir)
//   fn skySunDisk( dir: vec3f ) -> vec3f           sun disk radiance (atmospheric transmittance included)
//   fn skyStars( dir: vec3f ) -> vec3f
//   fn skyMoon( dir: vec3f ) -> vec3f
//   fn skyMoonSky( dir: vec3f ) -> vec3f           faint moonlit sky + aureole
//   fn skyBackground( dir: vec3f, starK: f32 ) -> vec3f   everything behind the clouds but the disks
//   fn skyRadiance( dir: vec3f, withSun: bool ) -> vec3f  no clouds
//   fn skyRadianceWithClouds( dir: vec3f, withSun: bool ) -> vec3f   panorama clouds composited
//   fn skyReflectionRadiance( dir: vec3f ) -> vec3f       water reflections (no moon disk, a trace of stars)
//   fn skyViewRadiance( dir: vec3f ) -> vec3f             main view (full resolution view clouds)
// `sky.background`: the scene background for SceneRenderer.background (draw( renderPassEncoder )).

const STAR_CELLS = 160; // cells per half cube face (one star candidate per cell, ~9 px at 25 px/deg)
const STAR_SIGMA = 0.1; // star PSF (cells, ~1 px)
const MW = new Vector3( 0.3, 0.2, 1 ).normalize(); // pole of the Milky Way band
// reflections spread point sources over rough water: only a trace of the stars survives
const STAR_REFLECTION = 0.08;
// The sky as the water mirrors it, baked into one map (Sky.updateReflection). Azimuth runs along u as a "diamond"
// angle, z / ( |x| + |z| ) by quadrant, which needs no inverse trigonometry to find; v is sqrt( sin( elevation ) ),
// which spends a quarter of its rows on the first four degrees over the horizon: where the sky's gradient is, and
// where water seen at a grazing angle looks. 1024 columns: twice the cloud panorama's, so nothing of it is lost.
const REFL_W = 1024, REFL_H = 256;
const REFL_STRIDE = 4; // a quarter of the rows, interleaved, is baked again each frame
// the scene's motion / water-mask targets, where it still has them (SceneRenderer.SCENE_FORMATS)
const MRT = SCENE_FORMATS.length >= 3;

const f = ( x ) => {

	const s = String( x );
	return s.includes( '.' ) || s.includes( 'e' ) ? s : s + '.0';

};

export class Sky {

	constructor( atmosphere ) {

		this.atmosphere = atmosphere;
		this.clouds = null; // set later: Clouds (module with cloudsSample / cloudsSampleView)
		this.params = new UniformBlock( 'SkyParams', {
			moonDir: [ 'vec3f', new Vector3( - 0.3, 0.5, 0.8 ).normalize() ],
			sunDiskIntensity: [ 'f32', 1 ],
			starIntensity: [ 'f32', 0 ],
		}, { label: 'sky' } );
		this.sunDiskIntensity = this.params.fields.sunDiskIntensity;
		this.moonDir = this.params.fields.moonDir;
		this.starIntensity = this.params.fields.starIntensity;
		this._module = null;
		this._background = null;
		this.reflectionMap = new Texture( { label: 'skyReflection', width: REFL_W, height: REFL_H, format: 'rgba16float', usage: [ 'sample', 'storage' ] } );
		this._reflModule = null;
		this._reflKernel = null;
		this._reflParams = null;
		this._reflFrame = - 1;

	}

	get module() {

		if ( ! this._module ) this._module = this._buildModule();
		return this._module;

	}

	_buildModule() {

		const clouds = this.clouds;
		const deps = [ commonModule, this.atmosphere.module ];
		if ( clouds ) deps.push( clouds.module );
		const composite = ( sampler ) => clouds
			? `let c = ${ sampler }( dir );\n\treturn base * c.a + c.rgb;`
			: 'return base;';

		return new ShaderModule( {
			name: 'sky',
			deps,
			uniforms: this.params,
			uniformName: 'skyParams',
			code: /* wgsl */`
// hash without sine (D. Hoskins): keeps full precision for large integer coordinates
fn skyHash13( p: vec3f ) -> f32 {
	var p3 = fract( p * vec3f( 0.1031, 0.1030, 0.0973 ) );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

// Sun disk radiance along dir (already includes atmospheric transmittance).
fn skySunDisk( dir: vec3f ) -> vec3f {
	let cosA = dot( dir, atmosphereParams.sunDir ); // the real sun (frame.sunDir is the moon at night)
	let ang = acos( clamp( cosA, -1.0, 1.0 ) );
	let r = ang / ${ f( SUN_ANGULAR_RADIUS ) };
	let mask = smoothstep( 1.0, 0.9, r );
	let mu = sqrt( max( 1.0 - r * r, 0.0 ) );
	let limb = 1.0 - 0.6 * ( 1.0 - mu );
	let T = atmosphereTransmittanceToSpace( dir );
	// physically the disk radiance is E / solid angle (~1.6e5); clamp for fp16 targets
	return T * mask * limb * 2500.0 * skyParams.sunDiskIntensity * smoothstep( -0.02, 0.0, dir.y );
}

// Stars: one candidate per cell of a cube-face grid, jittered inside it, with a power law
// magnitude distribution (few bright stars, many faint ones), denser along the Milky Way. They
// come out after civil twilight: the brightest first, the faintest once the sky is fully dark.
fn skyStars( dir: vec3f ) -> vec3f {
	// cube face coordinates
	let a = abs( dir );
	let onX = a.x > a.y && a.x > a.z;
	let onY = a.y > a.z;
	let face = select( select( sign( dir.z ) + 8.0, sign( dir.y ) + 5.0, onY ), sign( dir.x ) + 2.0, onX );
	let uv = select( select( dir.xy / a.z, dir.xz / a.y, onY ), dir.yz / a.x, onX ) * ${ f( STAR_CELLS ) };
	let cell = vec3f( floor( uv ), face );
	let h = skyHash13( cell );
	let bx = dot( dir, vec3f( ${ f( MW.x ) }, ${ f( MW.y ) }, ${ f( MW.z ) } ) ) * 4.0;
	let band = exp( - bx * bx );
	// the cell holds a star with probability P (higher along the Milky Way); an independent
	// uniform u ranks its brightness: N( < m ) ~ 10^( m / 2 ), brightest about magnitude -1
	let has = h < band * 0.035 + 0.025;
	let uc = max( skyHash13( cell + 7.7 ), 2e-4 );
	let m = log2( uc ) * 0.602 + 6.5;
	// limiting magnitude: -1 when the sun is 6 deg below the horizon, 6.5 below 16 deg
	let dark = 1.0 - smoothstep( -0.28, -0.1, atmosphereParams.sunDir.y );
	let vis = smoothstep( m - 0.6, m + 0.6, dark * 7.5 - 1.0 ) * select( 0.0, 1.0, has );
	// angular distance to the star (isotropic whatever the cube face distortion), in cells
	let sp = ( floor( uv ) + vec2f( skyHash13( cell + 3.1 ), skyHash13( cell + 5.7 ) ) * 0.4 + 0.3 ) / ${ f( STAR_CELLS ) };
	let sdir = normalize( select( select( vec3f( sp, sign( dir.z ) ), vec3f( sp.x, sign( dir.y ), sp.y ), onY ), vec3f( sign( dir.x ), sp ), onX ) );
	let d = length( dir - sdir ) * ${ f( STAR_CELLS ) };
	// flux relative to a magnitude 6.5 star; bright stars look bigger (glare), not just clipped
	let flux = pow( uc, -0.8 );
	let size = log2( flux ) * 0.08 + 1.0;
	let psf = exp( d * d / ( size * size ) * ${ f( - 0.5 / ( STAR_SIGMA * STAR_SIGMA ) ) } ) / ( size * size );
	// subtle scintillation, stronger low in the sky
	let tw = sin( frame.time * ( skyHash13( cell + 13.3 ) * 9.0 + 5.0 ) + h * 60.0 ) * mix( 0.18, 0.06, sat( dir.y * 2.0 ) ) + 1.0;
	let col = mix( vec3f( 1.0, 0.8, 0.6 ), vec3f( 0.75, 0.85, 1.0 ), skyHash13( cell + 17.0 ) ) * 0.5 + 0.5;
	let star = col * ( psf * flux * vis * tw * 0.0075 );
	// diffuse glow of the Milky Way
	let glow = vec3f( 0.55, 0.6, 0.75 ) * ( band * dark * 0.0035 );
	// atmospheric extinction toward the horizon
	return ( star + glow ) * skyParams.starIntensity * smoothstep( 0.0, 0.2, dir.y );
}

fn skyMoon( dir: vec3f ) -> vec3f {
	let cosA = dot( dir, skyParams.moonDir );
	let ang = acos( clamp( cosA, -1.0, 1.0 ) );
	let r = ang / 0.0048;
	let mask = smoothstep( 1.0, 0.92, r );
	return vec3f( 0.9, 0.92, 1.0 ) * mask * 3.0 * skyParams.starIntensity * smoothstep( -0.02, 0.02, dir.y );
}

// Faint blue-grey moonlit sky (a little brighter toward the horizon) and the moon's aureole.
// Physically dim: about the level of the app's night ambient light.
fn skyMoonSky( dir: vec3f ) -> vec3f {
	let cosA = dot( dir, skyParams.moonDir );
	let ang = acos( clamp( cosA, -1.0, 1.0 ) );
	let aureole = exp( ang * -14.0 ) * 2.4 + exp( ang * -2.5 ) * 0.9;
	let grad = mix( 1.7, 1.0, sat( dir.y * 3.0 ) );
	let up = smoothstep( -0.05, 0.15, skyParams.moonDir.y );
	return vec3f( 0.005, 0.0068, 0.0105 ) * ( grad + aureole ) * frame.night * up;
}

// Everything behind the clouds except the sun and moon disks. The night terms are only
// evaluated at night (uniform branch).
fn skyBackground( dir: vec3f, starK: f32 ) -> vec3f {
	var L = atmosphereSkyLuminance( dir );
	if ( skyParams.starIntensity > 0.001 ) {
		L += skyMoonSky( dir ) + skyStars( dir ) * starK;
	}
	return L;
}

// Full sky radiance for a direction (no clouds).
fn skyRadiance( dir: vec3f, withSun: bool ) -> vec3f {
	var L = skyBackground( dir, 1.0 ) + skyMoon( dir );
	if ( withSun ) { L += skySunDisk( dir ); }
	return L;
}

// Sky with clouds composited (low resolution cloud panorama). withSun = false (environment
// map): no sun or moon disk, the key light is lit directly.
fn skyRadianceWithClouds( dir: vec3f, withSun: bool ) -> vec3f {
	var base: vec3f;
	if ( withSun ) { base = skyBackground( dir, 1.0 ) + skyMoon( dir ) + skySunDisk( dir ); }
	else { base = skyBackground( dir, ${ f( STAR_REFLECTION ) } ); }
	${ composite( 'cloudsSample' ) }
}

// Water reflections: no moon disk (the water's specular lobe reflects the key light) and only a
// trace of the stars, which rough water would spread into flickering sparkles.
// The clouds are in it (the low resolution panorama): the water mirrors the sky as it is, clouds and all.
// (The water shader reads the same thing from one baked map: skyReflectionFast, see Sky.reflectionModule.)
fn skyReflectionRadiance( dir: vec3f ) -> vec3f {
	let base = skyBackground( dir, ${ f( STAR_REFLECTION ) } );
	${ composite( 'cloudsSample' ) }
}

// Main view background: full resolution clouds for the camera's view (the sun's disc behind them
// with cloudsSunTransmittance: no sun through the cut-off remainder of thick cloud)
fn skyViewRadiance( dir: vec3f ) -> vec3f {
	let base = skyBackground( dir, 1.0 ) + skyMoon( dir );
	let sun = skySunDisk( dir );
	${ clouds ? `let c = cloudsSampleView( dir );
	return base * c.a + sun * cloudsSunTransmittance( c.a ) + c.rgb;` : 'return base + sun;' }
}
`,
		} );

	}

	// ------------------------------------------------------------ the sky as the water mirrors it

	// One small map holds everything a reflected ray can see of the sky: atmosphere, moonlit sky and the clouds over
	// them. The water shader finds it with one bilinear fetch and a division, where it rebuilt the atmosphere's
	// sky-view coordinates for every pixel (two acos, three square roots, two normalisations) and would need an
	// atan2 and another acos on top to add the cloud panorama. rgb: radiance, the clouds composited; a: what the
	// clouds let through (the stars are too fine for the map: at night they are added behind the clouds).
	get reflectionModule() {

		if ( ! this._reflModule ) this._reflModule = new ShaderModule( {
			name: 'skyReflection',
			deps: [ this.module ],
			bindings: { skyReflMap: { texture: this.reflectionMap } },
			code: /* wgsl */`
// dir: unit, in the upper hemisphere (the water mirrors nothing from below the horizon)
fn skyReflectionFast( dir: vec3f ) -> vec3f {
	let r = dir.z / max( abs( dir.x ) + abs( dir.z ), 1e-8 );
	let u = select( 2.0 - r, r, dir.x >= 0.0 ) * 0.25;
	let v = sqrt( clamp( dir.y, 0.0, 1.0 ) );
	// (v lands on the row centres: the repeat sampler wraps u, which is periodic, and never v)
	let s = textureSampleLevel( skyReflMap, smpLinearRepeat, vec2f( u, ( v * ${ f( REFL_H - 1 ) } + 0.5 ) / ${ f( REFL_H ) } ), 0.0 );
	var L = s.rgb;
	if ( skyParams.starIntensity > 0.001 ) { L += skyStars( dir ) * ( ${ f( STAR_REFLECTION ) } * s.a ); }
	return L;
}
`,
		} );
		return this._reflModule;

	}

	_buildReflection() {

		const clouds = this.clouds;
		this._reflParams = new UniformBlock( 'SkyReflBake', {
			stride: [ 'u32', 1 ], // rows baked by a dispatch: every stride-th,
			phase: [ 'u32', 0 ], // starting with this one
			pad0: [ 'u32', 0 ],
			pad1: [ 'u32', 0 ],
		}, { label: 'skyReflBake' } );
		this._reflKernel = new ComputeKernel( {
			label: 'Sky Reflection Map',
			modules: [ this.module ],
			bindings: {
				skyReflBake: { uniform: this._reflParams },
				skyReflOut: { storageTexture: this.reflectionMap, access: 'write' }
			},
			workgroupSize: [ 8, 8, 1 ],
			code: /* wgsl */`
@compute @workgroup_size( WG_X, WG_Y, WG_Z )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let px = gid.x;
	let py = gid.y * skyReflBake.stride + skyReflBake.phase;
	if ( px >= ${ REFL_W }u || py >= ${ REFL_H }u ) { return; }
	// the inverse of skyReflectionFast's mapping, at the texel's centre
	let t = ( f32( px ) + 0.5 ) * ${ f( 4 / REFL_W ) };
	let q = floor( t );
	let fr = t - q;
	var h = vec2f( fr, fr - 1.0 );
	if ( q < 0.5 ) { h = vec2f( 1.0 - fr, fr ); }
	else if ( q < 1.5 ) { h = vec2f( - fr, 1.0 - fr ); }
	else if ( q < 2.5 ) { h = vec2f( fr - 1.0, - fr ); }
	let vy = f32( py ) * ${ f( 1 / ( REFL_H - 1 ) ) };
	let y = vy * vy;
	let hn = normalize( h ) * sqrt( max( 1.0 - y * y, 0.0 ) );
	let dir = vec3f( hn.x, y, hn.y );
	var L = atmosphereSkyLuminance( dir );
	if ( skyParams.starIntensity > 0.001 ) { L += skyMoonSky( dir ); }
	${ clouds ? '\tlet c = cloudsSample( dir );\n\ttextureStore( skyReflOut, vec2u( px, py ), vec4f( L * c.a + c.rgb, c.a ) );' : '\ttextureStore( skyReflOut, vec2u( px, py ), vec4f( L, 1.0 ) );' }
}`,
		} );

	}

	// Bake the map again: all of it the first time, then a quarter of its rows a frame, interleaved, so the rows a
	// bilinear fetch blends are at most three frames apart (the sky and the cloud panorama change far slower than
	// that). Once a frame, after the atmosphere and the clouds have been updated.
	updateReflection() {

		if ( ! this._reflKernel ) this._buildReflection();
		const P = this._reflParams.fields;
		if ( this._reflFrame < 0 ) {
			P.stride.value = 1;
			P.phase.value = 0;
			this._reflKernel.dispatch( [ REFL_W / 8, REFL_H / 8, 1 ] );
			this._reflFrame = 0;
			return;
		}
		P.stride.value = REFL_STRIDE;
		P.phase.value = this._reflFrame % REFL_STRIDE;
		this._reflFrame ++;
		this._reflKernel.dispatch( [ REFL_W / 8, REFL_H / REFL_STRIDE / 8, 1 ] );

	}

	// The main view background (SceneRenderer.background): drawn after the opaques where the depth is
	// still 0 (reversed-Z clear), writes the sky color, the camera-only motion of a direction at infinity
	// and a zero water mask.
	get background() {

		if ( ! this._background ) {

			const pass = new FullscreenPass( {
				label: 'sky background',
				modules: [ this.module ],
				colorFormats: SCENE_FORMATS,
				depthFormat: DEPTH_FORMAT,
				depthCompare: 'equal',
				depthWrite: false,
				depth: 0,
				code: /* wgsl */`
struct SkyOut {
	@location( 0 ) color: vec4f,
	${ MRT ? '\t@location( 1 ) velocity: vec4f,\n\t@location( 2 ) mask: vec4f,' : '' }
};
@fragment fn fs( in: FSIn ) -> SkyOut {
	let uv = in.pos.xy * frame.invResolution;
	let dir = viewRay( uv );
	var o: SkyOut;
	o.color = vec4f( skyViewRadiance( dir ), 1.0 );
	${ MRT ? `
	// a direction at infinity: only the camera rotation moves it
	let c = frame.viewProjNoJitter * vec4f( dir, 0.0 );
	let p = frame.prevViewProjNoJitter * vec4f( dir, 0.0 );
	let cur = c.xy / max( abs( c.w ), 1e-6 ) * sign( c.w );
	let prev = p.xy / max( abs( p.w ), 1e-6 ) * sign( p.w );
	o.velocity = vec4f( select( vec2f( 0.0 ), ( cur - prev ) * vec2f( 0.5, -0.5 ), c.w > 1e-6 && p.w > 1e-6 ), 0.0, 1.0 );
	o.mask = vec4f( 0.0 );` : '' }
	return o;
}
`,
			} );
			this._background = { pass, draw: ( rp ) => pass.draw( rp ) };

		}

		return this._background;

	}

	// three-compatible alias
	backgroundNode() {

		return this.background;

	}

}

// Simple solar position model. Returns direction toward the sun (world: +x east, -z north, +y up).
export function sunDirectionFromTime( hours, latitudeDeg = 24, declinationDeg = 6, out = new Vector3() ) {

	const phi = MathUtils.degToRad( latitudeDeg );
	const dec = MathUtils.degToRad( declinationDeg );
	const H = MathUtils.degToRad( ( hours - 12 ) * 15 );
	const east = - Math.cos( dec ) * Math.sin( H );
	const north = Math.cos( phi ) * Math.sin( dec ) - Math.sin( phi ) * Math.cos( dec ) * Math.cos( H );
	const up = Math.sin( phi ) * Math.sin( dec ) + Math.cos( phi ) * Math.cos( dec ) * Math.cos( H );
	return out.set( east, up, - north ).normalize();

}
