import { Vector2, Vector3, Euler, Quaternion, Color, Mesh } from '../engine/index.js';
import { SRGBColorSpace } from '../engine/math/index.js';
import { ShaderModule, UniformBlock, Material, commonModule } from '../engine/webgpu.js';
import { G } from '../core/Globals.js';
import { LAYERS } from '../core/SceneRenderer.js';
import { Noise2D } from '../util/Noise.js';
import { sampleIslandField, sampleIslandCode, seaDistance } from '../islands/IslandGen.js';
import {
	mulberry32, createPalmFrondTexture, createFernFrondTexture, createLeafClusterTexture,
	createCypressFoliageTexture, createBananaLeafTexture, createSpanishMossTexture, leanTree,
	createRockNoiseTexture, ROCK_TILE_M,
} from './FloraTextures.js';
import {
	FLORA_RECORD, createInstancedFlora, palmLeanOf,
	buildPalm, buildTreeFern, buildBroadleaf, buildTropicalBanana,
	buildMangrove, buildBaldCypress, buildSpanishMoss,
	buildShrub, buildCalamites, buildSedge,
	buildReedStand, buildLilyPadCluster, buildCypressKnees,
	buildDeadSnag, buildFallenLog, buildBoulder, buildCoconut,
} from './FloraGeometry.js';

import { ViewCull, CellSet, sectorOrder, visibleRuns, NO_RUNS, CullState } from './CellCull.js';
import { bakeImposterAtlas, buildImposterCard, createImposterMaterial } from './Imposters.js';
const TAU = Math.PI * 2;
// Three levels of detail by distance from the eye, per instance (not per cell): the full plant out to nearX, the
// simplified mesh out to midX, and beyond it an upright card (Imposters.js). Each hand-over is a dithered
// cross-fade over a band of metres, both levels drawn in the band and each keeping the pixels the other drops.
const BAND_TREE = 26; // m, full -> simplified
const BAND_IMP = 48; // m, simplified -> card
const BAND_UNDER = 10;
const BAND_UNDER_IMP = 16;
const RELAYOUT_MACRO = 9; // m the eye walks before the canopy's levels are laid out again
const RELAYOUT_MICRO = 5;
// live scale on the hand-over distances (the performance panel's "plant detail"): < 1 brings the cheaper levels nearer
export const FloraLOD = { scale: 1 };
const VEG_KEEP = 0.75; // share of the trees, understory and wetland plants grown: a quarter fewer (grass has its own system; boulders are rock, not planted)
const MACRO_CELL = 64; // m, canopy & landmark trees
const MICRO_CELL = 24; // m, understory, swamp props, lily pads, boulders

const sstep = ( a, b, x ) => {

	const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) );
	return t * t * ( 3 - 2 * t );

};

function hashCell( cx, cz, salt ) {

	let h = ( Math.imul( cx | 0, 73856093 ) ^ Math.imul( cz | 0, 19349663 ) ^ Math.imul( salt | 0, 83492791 ) ) >>> 0;
	h = Math.imul( h ^ ( h >>> 15 ), 2246822507 );
	h = Math.imul( h ^ ( h >>> 13 ), 3266489909 );
	return ( h ^ ( h >>> 16 ) ) >>> 0;

}

const TIERS = {
	high: {
		macroRadius: 880, nearTree: 190, midTree: 420, microRadius: 195, nearUnder: 76, midUnder: 132, density: 1.0,
		cap: {
			palmNear: 1200, palmFar: 4800,
			treefernNear: 840, treefernFar: 3520,
			broadleafNear: 1620, broadleafFar: 7600,
			bananaNear: 950, bananaFar: 3120,
			mangroveNear: 980, mangroveFar: 3640,
			cypressNear: 600, cypressFar: 2400,
			mossNear: 850,
			snagNear: 260, snagFar: 900,
			shrubNear: 3520, shrubFar: 7820,
			sedgeNear: 2200, sedgeFar: 5200,
			reedNear: 1800, reedFar: 3400,
			lilyNear: 1400, lilyFar: 2600,
			calamites: 1400, knees: 1400, log: 650, boulder: 2470, coconut: 1000,
		},
	},
	balanced: {
		macroRadius: 760, nearTree: 160, midTree: 340, microRadius: 165, nearUnder: 62, midUnder: 110, density: 0.88,
		cap: {
			palmNear: 950, palmFar: 3600,
			treefernNear: 630, treefernFar: 2720,
			broadleafNear: 1220, broadleafFar: 5800,
			bananaNear: 720, bananaFar: 2340,
			mangroveNear: 750, mangroveFar: 2860,
			cypressNear: 460, cypressFar: 1850,
			mossNear: 640,
			snagNear: 200, snagFar: 700,
			shrubNear: 2640, shrubFar: 5950,
			sedgeNear: 1700, sedgeFar: 3900,
			reedNear: 1400, reedFar: 2600,
			lilyNear: 1050, lilyFar: 1950,
			calamites: 1050, knees: 1050, log: 500, boulder: 1870, coconut: 750,
		},
	},
	light: {
		macroRadius: 560, nearTree: 120, midTree: 250, microRadius: 122, nearUnder: 46, midUnder: 82, density: 0.68,
		cap: {
			palmNear: 550, palmFar: 2200,
			treefernNear: 390, treefernFar: 1680,
			broadleafNear: 720, broadleafFar: 3400,
			bananaNear: 420, bananaFar: 1430,
			mangroveNear: 470, mangroveFar: 1760,
			cypressNear: 290, cypressFar: 1150,
			mossNear: 360,
			snagNear: 120, snagFar: 420,
			shrubNear: 1520, shrubFar: 3570,
			sedgeNear: 1000, sedgeFar: 2400,
			reedNear: 850, reedFar: 1600,
			lilyNear: 620, lilyFar: 1200,
			calamites: 650, knees: 650, log: 320, boulder: 1170, coconut: 450,
		},
	},
};

const FLORA_WGSL = /* wgsl */`
// smooth 0..1 across the band [ a, b ] of distance d
fn floraBand( a: f32, b: f32, d: f32 ) -> f32 {
	let t = clamp( ( d - a ) / max( b - a, 1e-3 ), 0.0, 1.0 );
	return t * t * ( 3.0 - 2.0 * t );
}
// Bayer 4x4 threshold in (0, 1) at a pixel: the level-of-detail cross-fade's ordered dither. Fixed from frame to
// frame (there is no temporal resolve here to hide a moving pattern behind).
fn floraBayer( pixel: vec2f ) -> f32 {
	let p = vec2u( pixel );
	let x0 = p.x & 1u; let x1 = ( p.x >> 1u ) & 1u;
	let y0 = p.y & 1u; let y1 = ( p.y >> 1u ) & 1u;
	let v = ( ( x0 ^ y0 ) << 3u ) | ( y0 << 2u ) | ( ( x1 ^ y1 ) << 1u ) | y1;
	return ( f32( v ) + 0.5 ) / 16.0;
}

fn floraQuatRotate( q: vec4f, v: vec3f ) -> vec3f {
	let t = 2.0 * cross( q.xyz, v );
	return v + q.w * t + cross( q.xyz, t );
}

fn floraHash21( p: vec2f ) -> f32 {
	var p3 = fract( vec3f( p.xyx ) * 0.1031 );
	p3 += dot( p3, p3.yzx + 33.33 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

fn floraVnoise( p: vec2f ) -> f32 {
	let i = floor( p );
	let f = fract( p );
	let u = f * f * ( 3.0 - 2.0 * f );
	let a = floraHash21( i );
	let b = floraHash21( i + vec2f( 1.0, 0.0 ) );
	let c = floraHash21( i + vec2f( 0.0, 1.0 ) );
	let d = floraHash21( i + vec2f( 1.0, 1.0 ) );
	return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

fn floraHash31( p: vec3f ) -> f32 {
	var p3 = fract( p * 0.1031 );
	p3 += dot( p3, p3.zyx + 31.32 );
	return fract( ( p3.x + p3.y ) * p3.z );
}

fn floraNoise3( p: vec3f ) -> f32 {
	let i = floor( p );
	let f = fract( p );
	let u = f * f * ( 3.0 - 2.0 * f );
	let n000 = floraHash31( i );
	let n100 = floraHash31( i + vec3f( 1.0, 0.0, 0.0 ) );
	let n010 = floraHash31( i + vec3f( 0.0, 1.0, 0.0 ) );
	let n110 = floraHash31( i + vec3f( 1.0, 1.0, 0.0 ) );
	let n001 = floraHash31( i + vec3f( 0.0, 0.0, 1.0 ) );
	let n101 = floraHash31( i + vec3f( 1.0, 0.0, 1.0 ) );
	let n011 = floraHash31( i + vec3f( 0.0, 1.0, 1.0 ) );
	let n111 = floraHash31( i + vec3f( 1.0, 1.0, 1.0 ) );
	return mix( mix( mix( n000, n100, u.x ), mix( n010, n110, u.x ), u.y ), mix( mix( n001, n101, u.x ), mix( n011, n111, u.x ), u.y ), u.z );
}
`;

// The rock surface's noise texture, baked once (FloraTextures.createRockNoiseTexture) and shared
// by every untextured flora material — the rock branch samples it instead of evaluating
// floraNoise3 four times per pixel.
let _rockNoiseTex = null;
function rockNoiseTexture() {

	if ( ! _rockNoiseTex ) _rockNoiseTex = createRockNoiseTexture();
	return _rockNoiseTex;

}

function createFloraMaterial( {
	name, mapTex, sharedModule, terrainGPU, fadeDist,
	alphaTest = 0.36, leafRough = 0.50, glossy = false, isMoss = false, isLily = false,
} ) {

	const hasMap = !! mapTex;
	const bindings = hasMap ? { floraTex: { texture: mapTex } } : {};
	const texModule = hasMap ? new ShaderModule( {
		name: name + 'Tex',
		deps: [ commonModule ],
		bindings,
		code: `fn sampleFloraMap( uv: vec2f, gx: vec2f, gy: vec2f ) -> vec4f { return textureSampleGrad( floraTex, smpLinearClamp, clamp( uv, vec2f( 0.004 ), vec2f( 0.996 ) ), gx, gy ); }`,
	} ) : null;

	// Rock noise for the untextured, non-lily materials (the only ones whose surface shader has
	// the rock branch): triplanar-lite — one fetch per axis plane of the baked RGBA octave
	// texture, blended by the surface normal. 3 texture samples replace 4 floraNoise3 calls.
	const rockModule = ( ! hasMap && ! isLily ) ? new ShaderModule( {
		name: name + 'Rock',
		deps: [ commonModule ],
		bindings: { rockNoiseTex: { texture: rockNoiseTexture() } },
		code: /* wgsl */`
fn sampleRockNoise( P: vec3f, N: vec3f ) -> vec4f {
	let an = abs( N );
	let w = an / max( an.x + an.y + an.z, 1e-5 );
	let uv = P * ${ 1 / ROCK_TILE_M };
	return textureSample( rockNoiseTex, smpLinearRepeat, uv.zy ) * w.x
		+ textureSample( rockNoiseTex, smpLinearRepeat, uv.xz ) * w.y
		+ textureSample( rockNoiseTex, smpLinearRepeat, uv.xy ) * w.z;
}`,
	} ) : null;

	const modules = [ sharedModule ];
	if ( texModule ) modules.push( texModule );
	if ( rockModule ) modules.push( rockModule );
	if ( terrainGPU && terrainGPU.sunModulationModule ) modules.push( terrainGPU.sunModulationModule );

	const mat = new Material( {
		name,
		side: 'front', // single-sided (was 'double'): back faces cull in every pass — see REPORT §10 for what that means for this geometry
		vertexColors: true,
		roughness: 0.72,
		alphaTest: hasMap ? alphaTest : 0,
		modules,
		uniforms: {
			fadeDist: [ 'f32', fadeDist ],
		},
		attributes: {
			aFlora: 'vec4f',
			aPosScale: 'vec4f',
			aQuat: 'vec4f',
			aColorScale: 'vec4f',
		},
		varyings: {
			vTint: 'vec3f',
			vLift: 'f32',
			vWorldY: 'f32',
			vIsBark: 'f32',
			vRockP: 'vec3f',
			vRockN: 'vec3f',
			vMossy: 'f32',
			vLodIn: 'f32',
			vLodOut: 'f32',
		},
		vertex: /* wgsl */`
	let root = v.aPosScale.xyz;
	let scaleY = v.aPosScale.w;
	let scaleXZ = v.aColorScale.w;
	let dist = distance( floraParams.camPos, root );
	let fade = 1.0 - smoothstep( mat.fadeDist * 0.78, mat.fadeDist, dist );
	// this level's hand-over bands (per layer: draw.params.yz where it fades in, draw.params2.xy where it fades out)
	let lodIn = floraBand( draw.params.y, draw.params.z, dist );
	let lodOut = floraBand( draw.params2.x, draw.params2.y, dist );
	o.vLodIn = lodIn;
	o.vLodOut = lodOut;
	if ( fade <= 0.002 || lodIn <= 0.001 || lodOut >= 0.999 ) {
		v.useWorld = true;
		v.worldPos = vec3f( root.x, -9999.0, root.z );
		v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
		o.vTint = vec3f( 0.0 );
		o.vLift = 0.0;
		o.vWorldY = 0.0;
		o.vIsBark = 1.0;
		o.vRockP = vec3f( 0.0 );
		o.vRockN = vec3f( 0.0, 1.0, 0.0 );
		o.vMossy = 0.0;
		return;
	}

	let scale = vec3f( scaleXZ, scaleY, scaleXZ ) * fade;
	var localP = v.position * scale;
	var worldP = root + floraQuatRotate( v.aQuat, localP );
	var worldN = normalize( floraQuatRotate( v.aQuat, v.normal / max( scale, vec3f( 1e-4 ) ) ) );

	// Billboard leaf cards (aFlora.z = cardSize > 0) using uniform camera basis so shadow & main passes match
	let cardSize = v.aFlora.z * scaleXZ * fade;
	if ( cardSize > 0.0005 ) {
		worldP += ( floraParams.camRight * v.aFlora.x + floraParams.camUp * v.aFlora.y ) * cardSize;
	}

	// Travelling trade-wind gust + harmonic sway (or gentle ripple bobbing for floating lily pads)
	let swayWeight = v.aFlora.w;
	if ( swayWeight > 0.0001 ) {
		let worldCoord = root.xz + floraParams.worldOffset;
		${ isLily ? `
		let bob = sin( floraParams.time * 1.45 + dot( worldCoord, vec2f( 0.45, 0.37 ) ) + localP.x * 1.1 ) * 0.014;
		worldP.y += bob;
		worldP.x += cos( floraParams.time * 0.7 + worldCoord.y * 0.3 ) * 0.015;` : `
		let gust = floraVnoise( worldCoord * 0.030 - floraParams.gustOffset * 0.045 );
		let phase = floraParams.time * ( 1.45 + floraParams.windAmt * 0.65 ) + dot( worldCoord, vec2f( 0.18, 0.13 ) ) + localP.x * 0.55;
		let flutter = sin( phase * 2.15 + localP.z * 1.35 ) * 0.24;
		let amp = ( 0.32 + floraParams.windAmt * 1.30 ) * swayWeight * scaleY;
		let wd = floraParams.windDir;
		let perp = vec2f( -wd.y, wd.x );
		let dispXZ = ( wd * ( 0.38 + gust * 1.05 + sin( phase ) * 0.34 ) + perp * ( cos( phase * 0.82 ) * 0.22 + flutter ) ) * amp;
		worldP.x += dispXZ.x;
		worldP.z += dispXZ.y;
		worldP.y -= length( dispXZ ) * 0.20;` }
	}

	let isBark = select( 0.0, 1.0, v.uv.x > 1.5 );
	// Calibrated PBR per-instance modulation (no artificial 2x overbrightening -> deep realistic tropical foliage!)
	let barkVar = mix( vec3f( 0.84, 0.82, 0.78 ), vec3f( 1.14, 1.10, 1.05 ), clamp( dot( v.aColorScale.rgb, vec3f( 0.35, 0.50, 0.15 ) ), 0.0, 1.0 ) );
	let instMul = mix( v.aColorScale.rgb, barkVar, isBark );

	v.useWorld = true;
	v.worldPos = worldP;
	v.worldNormal = worldN;
	o.vTint = v.color.rgb * instMul;
	o.vLift = max( worldP.y - root.y, 0.0 );
	o.vWorldY = worldP.y;
	o.vIsBark = isBark;
	// rock surface inputs: object-space position (stable under the floating origin), world
	// normal, and moss amount carried by the instance tint's green excess
	o.vRockP = v.position * vec3f( scaleXZ, scaleY, scaleXZ ) + vec3f( v.aColorScale.r * 13.7, 0.0, v.aColorScale.b * 7.3 );
	o.vRockN = worldN;
	o.vMossy = smoothstep( 0.015, 0.08, v.aColorScale.g - max( v.aColorScale.r, v.aColorScale.b ) );
`,
		surface: /* wgsl */`
	var alb = in.vs.vTint;
	var rough = 0.78;
	var ao = mix( 0.58, 1.0, smoothstep( 0.0, 1.4, in.vs.vLift ) );
	${ hasMap ? `
	let uvGx = dpdx( in.uv );
	let uvGy = dpdy( in.uv );
	if ( in.vs.vIsBark < 0.5 ) {
		let tex = sampleFloraMap( in.uv, uvGx, uvGy );
		s.alpha = tex.a;
		alb = alb * tex.rgb * ${ isMoss ? '1.12' : '1.08' };
		rough = ${ leafRough.toFixed( 2 ) };
		ao = mix( ${ isMoss ? '0.78' : '0.68' }, 1.0, smoothstep( 0.1, 2.4, in.vs.vLift ) );
	} else {
		s.alpha = 1.0;
		// Ringed bark / fibrous grain along stem + damp waterline darkening & subtle mossy sheen on wet roots
		let ring = sin( in.uv.y * 148.0 + sin( in.uv.x * 11.0 ) * 1.4 ) * 0.075 + 0.96;
		let waterWet = 1.0 - smoothstep( -0.05, 0.78, in.vs.vWorldY );
		alb = alb * ring * mix( 1.0, 0.52, waterWet );
		rough = mix( 0.86, 0.34, waterWet );
		ao = mix( 0.54, 1.0, smoothstep( 0.0, 1.6, in.vs.vLift ) );
	}` : isLily ? `
	s.alpha = 1.0;
	// Glossy waxy floating water-lily pads
	rough = 0.32;
	ao = 0.95;` : `
	s.alpha = 1.0;
	let waterWet = 1.0 - smoothstep( -0.05, 0.52, in.vs.vWorldY );
	alb *= mix( 1.0, 0.56, waterWet );
	rough = mix( ${ glossy ? '0.46' : '0.68' }, 0.32, waterWet );
	if ( in.uv.y > 0.04 && in.uv.x < 2.15 ) {
		ao = mix( 0.44, 1.0, smoothstep( 0.0, 0.75, in.uv.y ) );
	}
	if ( in.uv.x > 3.0 ) {
		// ---- fractured rock: grain, strata, cracks, lichen, moss, wet / algae band. The four
		// noise octaves are sampled from the startup-baked rock texture (sampleRockNoise: one
		// triplanar-lite fetch set, channels = the old P*1.6 / P*4.7 / P*15 / P*41 octaves)
		// instead of four per-pixel floraNoise3 evaluations; the composition below is unchanged.
		let P = in.vs.vRockP;
		let Nw = normalize( in.vs.vRockN );
		let rockN = sampleRockNoise( P, Nw );
		let n1 = rockN.r;
		let n2 = rockN.g;
		let n3 = rockN.b;
		let n4 = rockN.a;
		let strata = sin( P.y * 8.5 + n1 * 5.5 + P.x * 0.6 ) * 0.5 + 0.5;
		var rc = in.vs.vTint * ( 0.74 + 0.42 * n1 ) * ( 0.88 + 0.24 * n2 ) * ( 0.92 + 0.16 * n3 ) * ( 0.95 + 0.1 * n4 ) * mix( 0.9, 1.07, strata );
		let crack = ( 1.0 - smoothstep( 0.0, 0.035, abs( n2 - 0.5 ) ) ) * smoothstep( 0.3, 0.6, n1 );
		let crackF = 1.0 - smoothstep( 0.0, 0.025, abs( n3 - 0.5 ) );
		rc = rc * ( 1.0 - crack * 0.55 ) * ( 1.0 - crackF * 0.22 );
		// grey-white and ochre lichen rosettes
		let lich = smoothstep( 0.68, 0.78, n3 * 0.55 + n2 * 0.45 );
		rc = mix( rc, mix( vec3f( 0.46, 0.45, 0.40 ), vec3f( 0.42, 0.30, 0.10 ), step( 0.5, n1 ) ), lich * 0.4 );
		// moss / ferny cushions on the up-facing facets and in the cracks (mossy instances)
		let up = Nw.y + ( n1 - 0.5 ) * 0.8 + ( n3 - 0.5 ) * 0.2;
		let mossAmt = clamp( smoothstep( 0.3, 0.72, up ) * in.vs.vMossy + crack * 0.4 * in.vs.vMossy, 0.0, 1.0 ) * smoothstep( 0.2, 0.9, in.vs.vWorldY );
		let mossC = mix( vec3f( 0.03, 0.06, 0.012 ), vec3f( 0.09, 0.14, 0.03 ), n3 ) * ( 0.85 + 0.3 * n4 );
		rc = mix( rc, mossC, mossAmt * 0.9 );
		// darker wet rock + green-brown algae fringe at and below the waterline
		let wetR = 1.0 - smoothstep( -0.1, 0.55, in.vs.vWorldY );
		let algae = wetR * smoothstep( 0.35, 0.65, n2 ) * ( 1.0 - smoothstep( -0.9, -0.2, -in.vs.vWorldY - 0.9 ) );
		rc = mix( rc, rc * vec3f( 0.42, 0.44, 0.38 ), wetR );
		rc = mix( rc, vec3f( 0.035, 0.05, 0.02 ), algae * 0.6 );
		alb = rc;
		rough = mix( mix( 0.8, 0.94, n3 ) - mossAmt * 0.05, 0.28, wetR );
		ao = mix( 0.5, 1.0, smoothstep( 0.0, 0.8, in.vs.vLift ) ) * ( 1.0 - crack * 0.35 );
	}` }
	s.albedo = alb;
	s.roughness = rough;
	s.translucency = vec3f( 0.0 ); // translucency removed from the flora materials (perf edit, REPORT §10)
	s.ao = ao;
	// in a hand-over band: the incoming level keeps the pixels under the dither threshold, the outgoing one the rest
	if ( in.vs.vLodIn < 0.999 || in.vs.vLodOut > 0.001 ) {
		let t = floraBayer( in.pixel );
		if ( ! ( t < in.vs.vLodIn && t >= in.vs.vLodOut ) ) { discard; }
	}
`,
	} );
	if ( terrainGPU && terrainGPU.sunModulationModule ) {

		mat.defines.MATERIAL_SUN_MODULATION = 1;

	}
	return mat;

}

// a layer's hand-over bands as its draw parameters: [ role, inA, inB, outA, outB ] (none: fully in / never out)
const NO_IN = [ - 2, - 1 ], NO_OUT = [ 1e9, 1e9 + 1 ];

// How far a plant's geometry can reach from its root, per unit of instance scale: its farthest vertex, with that
// vertex's camera-facing leaf card ( aFlora.xy * aFlora.z ) and the widest sway the wind can give it. (The vertex
// stage: amp = ( 0.32 + 1.30 windAmt ) * sway * scaleY with windAmt <= 1.4, thrown at most 1.83 amp sideways and
// a fifth of that down: under 4 m per unit of sway weight.)
function builderReach( b ) {

	let reach = 0;
	const p = b.pos, f = b.flora;
	for ( let i = 0, j = 0; i < p.length; i += 3, j += 4 ) {

		const card = Math.hypot( f[ j ], f[ j + 1 ] ) * Math.max( f[ j + 2 ], 0 );
		const r = Math.hypot( p[ i ], p[ i + 1 ], p[ i + 2 ] ) + card + 4 * Math.max( f[ j + 3 ], 0 );
		if ( r > reach ) reach = r;

	}

	return reach;

}

export class IslandFlora {

	constructor( { scene, data, terrainGPU, quality = 'balanced', spawnPos = null } ) {

		this.scene = scene;
		this.data = data;
		this.terrainGPU = terrainGPU;
		this.tier = TIERS[ quality ] || TIERS.balanced;
		this.spawnVirtual = spawnPos ? { x: spawnPos.x + data.offsetX, z: spawnPos.z + data.offsetZ } : null;

		this._noiseA = new Noise2D( ( data.seed ^ 0x1f35a9c1 ) >>> 0 );
		this._noiseB = new Noise2D( ( data.seed ^ 0x7a92c4e3 ) >>> 0 );
		this._noiseC = new Noise2D( ( data.seed ^ 0x4b81d2f7 ) >>> 0 );

		this.params = new UniformBlock( 'FloraParams', {
			camPos: [ 'vec3f', new Vector3() ],
			camRight: [ 'vec3f', new Vector3( 1, 0, 0 ) ],
			camUp: [ 'vec3f', new Vector3( 0, 1, 0 ) ],
			windDir: [ 'vec2f', new Vector2( 1, 0 ) ],
			gustOffset: [ 'vec2f', new Vector2() ],
			worldOffset: [ 'vec2f', new Vector2() ],
			time: [ 'f32', 0 ],
			windAmt: [ 'f32', 0.4 ],
		}, { label: 'flora' } );
		this._gust = new Vector2();

		this.sharedModule = new ShaderModule( {
			name: 'floraShared',
			deps: [ commonModule ],
			uniforms: this.params,
			uniformName: 'floraParams',
			code: FLORA_WGSL,
		} );

		// Build crisp procedural botanical textures
		const frondTex = createPalmFrondTexture();
		const fernTex = createFernFrondTexture();
		const leafTex = createLeafClusterTexture();
		const cypressTex = createCypressFoliageTexture();
		const bananaTex = createBananaLeafTexture();
		const mossTex = createSpanishMossTexture();

		// Species-tuned PBR materials
		const t = this.tier;
		const palmMat = createFloraMaterial( { name: 'FloraPalm', mapTex: frondTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius, alphaTest: 0.34, leafRough: 0.42 } );
		const treeFernMat = createFloraMaterial( { name: 'FloraTreeFern', mapTex: fernTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius * 0.9, alphaTest: 0.34, leafRough: 0.52 } );
		const broadleafMat = createFloraMaterial( { name: 'FloraBroadleaf', mapTex: leafTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius, alphaTest: 0.38, leafRough: 0.52 } );
		const bananaMat = createFloraMaterial( { name: 'FloraBanana', mapTex: bananaTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius * 0.65, alphaTest: 0.34, leafRough: 0.32 } );
		const mangroveMat = createFloraMaterial( { name: 'FloraMangrove', mapTex: leafTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius * 0.92, alphaTest: 0.38, leafRough: 0.42 } );
		const cypressMat = createFloraMaterial( { name: 'FloraCypress', mapTex: cypressTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius, alphaTest: 0.34, leafRough: 0.58 } );
		const mossMat = createFloraMaterial( { name: 'FloraSpanishMoss', mapTex: mossTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.nearTree * 0.92, alphaTest: 0.26, leafRough: 0.84, isMoss: true } );
		const shrubMat = createFloraMaterial( { name: 'FloraShrub', mapTex: leafTex, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.microRadius, alphaTest: 0.38, leafRough: 0.48 } );
		const solidUnderMat = createFloraMaterial( { name: 'FloraSolidUnder', mapTex: null, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.microRadius, glossy: false } );
		const lilyMat = createFloraMaterial( { name: 'FloraLilyPad', mapTex: null, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.microRadius * 0.95, isLily: true } );
		const snagMat = createFloraMaterial( { name: 'FloraSnagWood', mapTex: null, sharedModule: this.sharedModule, terrainGPU, fadeDist: t.macroRadius * 0.85, glossy: false } );

		this.layers = {};
		// view culling (CellCull.js): how far each plant reaches from its root, the cells now in the buffers,
		// and the frustum of every camera a pass is drawn with
		this.reach = {};
		this.cull = new ViewCull();
		this.macroSet = new CellSet();
		this.microSet = new CellSet();
		// tailRoom: room after the layer's own instances for those of the near layer whose shadows it casts
		const addLayer = ( key, srcKey, builder, cap, mat, castShadow, set, tailRoom = 0 ) => {

			const inst = createInstancedFlora( builder, cap + tailRoom );
			const mesh = new Mesh( inst.geometry, mat );
			mesh.name = 'flora ' + key;
			mesh.frustumCulled = false;
			mesh.castShadow = castShadow;
			mesh.receiveShadow = true;
			mesh.staticVelocity = true;
			mesh.visible = false;
			mesh.layers.set( LAYERS.OPAQUE );
			// Drawn before the ground, near detail before far: what stands in front fills the depth buffer first
			// and the ground behind it is rejected before it is shaded (the same picture, fewer fragments).
			mesh.renderOrder = /Imp/.test( key ) ? - 28 : tailRoom || /Far|Lod/.test( key ) ? - 30 : - 40;
			mesh.drawParams = [ 0, NO_IN[ 0 ], NO_IN[ 1 ], NO_OUT[ 0 ], NO_OUT[ 1 ] ]; // no hand-over bands until a rebuild sets them
			scene.add( mesh );
			const layer = {
				...inst, capacity: cap, room: cap + tailRoom, mesh, n: 0, w: 0, tailN: 0,
				spans: [], tailSpans: [], allSpans: [], runs: [], cells: set, twin: null, lodOf: null, lod: null,
				// instances that may be drawn unseen to save a draw call: about 2,500 triangles' worth
				gap: Math.max( 1, Math.round( 2500 / ( builder.idx.length / 3 ) ) ),
			};
			this.reach[ srcKey ] = Math.max( this.reach[ srcKey ] || 0, builderReach( builder ) );
			mesh.onBeforeRender = ( _r, _s, camera ) => { mesh.instanceRanges = this._runs( layer, camera ); };
			this.layers[ key ] = layer;
			return layer;

		};
		// One plant in two levels of detail. Where the near one casts shadows the far one is its twin: in the
		// last shadow cascade, whose texels are decimetres wide, the twin's few triangles cast the same shadow
		// the full tree would, at an eighth of the work.
		// With a leaf texture (or `true`) given, the plant has a third level: an upright card of its far mesh baked
		// into the imposter atlas (Imposters.js), made once every far mesh is known (below). The far mesh then only
		// serves the middle distance, so its buffer is a part of what it was; the card takes the rest.
		const imposters = []; // { key, srcKey, builder, leafCanvas, cap, group, near, mid }
		const addLOD = ( nearKey, farKey, srcKey, build, seed, nearCap, farCap, mat, castShadow, set, shadowTwin = castShadow, leafTex = null ) => {

			const farBuilt = build( seed, true );
			const hasImp = !! leafTex;
			const midCap = hasImp ? Math.max( 8, Math.ceil( farCap * 0.4 ) ) : farCap;
			const near = addLayer( nearKey, srcKey, build( seed, false ), nearCap, mat, castShadow, set );
			const far = addLayer( farKey, srcKey, farBuilt, midCap, mat, shadowTwin, set, shadowTwin ? nearCap : 0 );
			if ( shadowTwin ) { near.twin = far; far.lodOf = near; }
			const group = set === this.macroSet ? 'macro' : 'micro';
			near.lod = { group, level: 0, hasImp };
			far.lod = { group, level: 1, hasImp };
			const chain = { src: srcKey, near, mid: far, imp: null };
			this.chains.push( chain );
			if ( hasImp ) imposters.push( { key: farKey.replace( 'Far', 'Imp' ), srcKey, builder: farBuilt, leafCanvas: leafTex === true ? null : leafTex.sourceCanvas || null, cap: farCap, group, chain } );

		};
		this.chains = []; // every plant's levels, near / mid / imp (imp may be null)

		const c = t.cap;
		const M = this.macroSet, U = this.microSet;

		// ---- MACRO CANOPY SPECIES
		const palmSeeds = [ 211, 264, 317, 358 ];
		this.palmLeans = palmSeeds.map( palmLeanOf );
		palmSeeds.forEach( ( seed, i ) => addLOD( 'palmNear' + i, 'palmFar' + i, 'palm' + i, buildPalm, seed, Math.ceil( c.palmNear / 4 ), Math.ceil( c.palmFar / 4 ), palmMat, true, M, true, frondTex ) );
		[ 1402, 1419, 1438 ].forEach( ( seed, i ) => addLOD( 'tfNear' + i, 'tfFar' + i, 'tf' + i, buildTreeFern, seed, Math.ceil( c.treefernNear / 3 ), Math.ceil( c.treefernFar / 3 ), treeFernMat, true, M, true, fernTex ) );
		[ 101, 138, 175 ].forEach( ( seed, i ) => addLOD( 'blNear' + i, 'blFar' + i, 'bl' + i, buildBroadleaf, seed, Math.ceil( c.broadleafNear / 3 ), Math.ceil( c.broadleafFar / 3 ), broadleafMat, true, M, true, leafTex ) );
		[ 411, 439, 467 ].forEach( ( seed, i ) => addLOD( 'banNear' + i, 'banFar' + i, 'ban' + i, buildTropicalBanana, seed, Math.ceil( c.bananaNear / 3 ), Math.ceil( c.bananaFar / 3 ), bananaMat, true, M, true, bananaTex ) );
		[ 1201, 1237, 1263 ].forEach( ( seed, i ) => addLOD( 'mgNear' + i, 'mgFar' + i, 'mg' + i, buildMangrove, seed, Math.ceil( c.mangroveNear / 3 ), Math.ceil( c.mangroveFar / 3 ), mangroveMat, true, M, true, leafTex ) );
		[ 1601, 1637, 1679 ].forEach( ( seed, i ) => addLOD( 'cypNear' + i, 'cypFar' + i, 'cyp' + i, buildBaldCypress, seed, Math.ceil( c.cypressNear / 3 ), Math.ceil( c.cypressFar / 3 ), cypressMat, true, M, true, cypressTex ) );
		[ 1711, 1747 ].forEach( ( seed, i ) => addLayer( 'mossNear' + i, 'moss' + i, buildSpanishMoss( seed, false ), Math.ceil( c.mossNear / 2 ), mossMat, false, M ) );
		[ 1301, 1318 ].forEach( ( seed, i ) => addLOD( 'snagNear' + i, 'snagFar' + i, 'snag' + i, buildDeadSnag, seed, Math.ceil( c.snagNear / 2 ), Math.ceil( c.snagFar / 2 ), snagMat, true, M, false, true ) );

		// ---- MICRO UNDERSTORY & WETLAND PROPS
		[ 601, 614, 627 ].forEach( ( seed, i ) => addLOD( 'shrubNear' + i, 'shrubFar' + i, 'shrub' + i, buildShrub, seed, Math.ceil( c.shrubNear / 3 ), Math.ceil( c.shrubFar / 3 ), shrubMat, true, U, true, leafTex ) );
		[ 861, 879 ].forEach( ( seed, i ) => addLOD( 'sedgeNear' + i, 'sedgeFar' + i, 'sedge' + i, buildSedge, seed, Math.ceil( c.sedgeNear / 2 ), Math.ceil( c.sedgeFar / 2 ), solidUnderMat, false, U ) );
		[ 801, 822 ].forEach( ( seed, i ) => addLOD( 'reedNear' + i, 'reedFar' + i, 'reed' + i, buildReedStand, seed, Math.ceil( c.reedNear / 2 ), Math.ceil( c.reedFar / 2 ), solidUnderMat, false, U ) );
		[ 901, 933 ].forEach( ( seed, i ) => addLOD( 'lilyNear' + i, 'lilyFar' + i, 'lily' + i, buildLilyPadCluster, seed, Math.ceil( c.lilyNear / 2 ), Math.ceil( c.lilyFar / 2 ), lilyMat, false, U ) );

		addLayer( 'calamites0', 'calamites0', buildCalamites( 1501, false ), Math.ceil( c.calamites / 2 ), solidUnderMat, false, U );
		addLayer( 'calamites1', 'calamites1', buildCalamites( 1523, true ), Math.ceil( c.calamites / 2 ), solidUnderMat, false, U );

		addLayer( 'knees0', 'knees0', buildCypressKnees( 1801, false ), Math.ceil( c.knees / 2 ), solidUnderMat, false, U );
		addLayer( 'knees1', 'knees1', buildCypressKnees( 1829, true ), Math.ceil( c.knees / 2 ), solidUnderMat, false, U );

		addLayer( 'log0', 'log0', buildFallenLog( 1103, false ), Math.ceil( c.log / 2 ), snagMat, true, U );
