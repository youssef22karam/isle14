// Imposters: the third, farthest level of detail of the island's plants. Each species' simplified ("far") mesh is
// drawn once, from the side, into one tile of an atlas — a software rasterisation on a 2D canvas at start-up, with
// the plant's own leaf textures on its leaf cards and its vertex colours on its wood — and far away the plant is
// one upright card carrying that tile: two triangles instead of a few hundred.
//
// The card turns about the plant's own axis to face the eye (a cylindrical billboard: from above it stays upright
// and thin like a tree does, it never lies down), it fades in through the same dithered band the mid level fades
// out of (IslandFlora.js), and it shrinks away at the planting radius like every other level. Lit by the scene like
// everything else: albedo from the tile, a normal that leans toward the eye and the sky, the flora material's
// translucency and base darkening. No shadows are cast by imposters (the last shadow cascade ends well inside the
// mid level's range).
import { Material, ShaderModule, commonModule } from '../engine/webgpu.js';
import { canvasToTexture } from './FloraTextures.js';

export const IMPOSTER_TILE = 192; // px, the side of one species' tile
const COLS = 8;

const LIN_TO_SRGB = new Uint8Array( 4096 );
for ( let i = 0; i < 4096; i ++ ) {

	const l = i / 4095;
	const s = l <= 0.0031308 ? l * 12.92 : 1.055 * Math.pow( l, 1 / 2.4 ) - 0.055;
	LIN_TO_SRGB[ i ] = Math.min( 255, Math.max( 0, Math.round( s * 255 ) ) );

}
const toSRGB = ( x ) => LIN_TO_SRGB[ Math.min( 4095, Math.max( 0, Math.round( x * 4095 ) ) ) ];

// The leaf texture multiplied by a vertex colour (the material does `tint * tex` per pixel; the bake does it per
// card with a small tinted copy, cached by the colour quantised to 5 bits a channel).
class TintedLeaves {

	constructor( canvas ) {

		this.src = canvas;
		this.size = 128;
		this.cache = new Map();

	}

	get( r, g, b ) {

		const key = ( ( r * 31 ) | 0 ) << 10 | ( ( g * 31 ) | 0 ) << 5 | ( ( b * 31 ) | 0 );
		let c = this.cache.get( key );
		if ( c ) return c;
		c = document.createElement( 'canvas' );
		c.width = c.height = this.size;
		const ctx = c.getContext( '2d' );
		ctx.drawImage( this.src, 0, 0, this.size, this.size );
		ctx.globalCompositeOperation = 'multiply';
		ctx.fillStyle = `rgb(${ toSRGB( r ) },${ toSRGB( g ) },${ toSRGB( b ) })`;
		ctx.fillRect( 0, 0, this.size, this.size );
		ctx.globalCompositeOperation = 'destination-in';
		ctx.drawImage( this.src, 0, 0, this.size, this.size );
		this.cache.set( key, c );
		return c;

	}

}

// Draw `img` so that its texture points (uv, 0..1) land on the screen points (x, y): the affine map of the first
// three corners, clipped to the polygon.
function drawTextured( ctx, img, pts, uvs ) {

	const S = img.width;
	const [ x0, y0 ] = pts[ 0 ], [ x1, y1 ] = pts[ 1 ], [ x2, y2 ] = pts[ 2 ];
	const u0 = uvs[ 0 ][ 0 ] * S, v0 = uvs[ 0 ][ 1 ] * S;
	const u1 = uvs[ 1 ][ 0 ] * S, v1 = uvs[ 1 ][ 1 ] * S;
	const u2 = uvs[ 2 ][ 0 ] * S, v2 = uvs[ 2 ][ 1 ] * S;
	const det = ( u1 - u0 ) * ( v2 - v0 ) - ( u2 - u0 ) * ( v1 - v0 );
	if ( Math.abs( det ) < 1e-6 ) return;
	const id = 1 / det;
	// screen = M * uv + t
	const a = ( ( x1 - x0 ) * ( v2 - v0 ) - ( x2 - x0 ) * ( v1 - v0 ) ) * id;
	const c = ( ( x2 - x0 ) * ( u1 - u0 ) - ( x1 - x0 ) * ( u2 - u0 ) ) * id;
	const b = ( ( y1 - y0 ) * ( v2 - v0 ) - ( y2 - y0 ) * ( v1 - v0 ) ) * id;
	const d = ( ( y2 - y0 ) * ( u1 - u0 ) - ( y1 - y0 ) * ( u2 - u0 ) ) * id;
	const e = x0 - a * u0 - c * v0;
	const f = y0 - b * u0 - d * v0;
	ctx.save();
	ctx.beginPath();
	// the polygon grown by half a pixel about its centre: no hairline between the two triangles of a quad
	let cx = 0, cy = 0;
	for ( const p of pts ) { cx += p[ 0 ]; cy += p[ 1 ]; }
	cx /= pts.length; cy /= pts.length;
	for ( let i = 0; i < pts.length; i ++ ) {

		const [ px, py ] = pts[ i ];
		const dx = px - cx, dy = py - cy, l = Math.hypot( dx, dy ) || 1;
		const gx = px + dx / l * 0.6, gy = py + dy / l * 0.6;
		if ( i === 0 ) ctx.moveTo( gx, gy ); else ctx.lineTo( gx, gy );

	}
	ctx.closePath();
	ctx.clip();
	ctx.setTransform( a, b, c, d, e, f );
	ctx.drawImage( img, 0, 0 );
	ctx.restore();

}

function fillFlat( ctx, pts, r, g, b ) {

	ctx.fillStyle = `rgb(${ toSRGB( r ) },${ toSRGB( g ) },${ toSRGB( b ) })`;
	ctx.beginPath();
	let cx = 0, cy = 0;
	for ( const p of pts ) { cx += p[ 0 ]; cy += p[ 1 ]; }
	cx /= pts.length; cy /= pts.length;
	for ( let i = 0; i < pts.length; i ++ ) {

		const [ px, py ] = pts[ i ];
		const dx = px - cx, dy = py - cy, l = Math.hypot( dx, dy ) || 1;
		const gx = px + dx / l * 0.5, gy = py + dy / l * 0.5;
		if ( i === 0 ) ctx.moveTo( gx, gy ); else ctx.lineTo( gx, gy );

	}
	ctx.closePath();
	ctx.fill();

}

// One species into one tile. The view is orthographic along -Z: x to the right, y up; faces are painted far to near.
function bakeTile( ctx, tx, ty, builder, leaves ) {

	const P = builder.pos, F = builder.flora, UV = builder.uv, C = builder.col, N = builder.nor, I = builder.idx;
	const n = P.length / 3;
	// the side-view corner of every vertex (leaf cards open toward the viewer: right = x, up = y)
	const sx = new Float32Array( n ), sy = new Float32Array( n ), sz = new Float32Array( n );
	let xr = 0, y0 = Infinity, y1 = - Infinity;
	for ( let i = 0; i < n; i ++ ) {

		const cs = Math.max( F[ i * 4 + 2 ], 0 );
		const x = P[ i * 3 ] + F[ i * 4 ] * cs, y = P[ i * 3 + 1 ] + F[ i * 4 + 1 ] * cs;
		sx[ i ] = x; sy[ i ] = y; sz[ i ] = P[ i * 3 + 2 ] + ( cs > 0 ? 0.001 : 0 );
		if ( Math.abs( x ) > xr ) xr = Math.abs( x );
		if ( y < y0 ) y0 = y;
		if ( y > y1 ) y1 = y;

	}
	if ( ! Number.isFinite( y0 ) ) return null;
	// the square of world the tile shows: centred over the root, standing on the lowest vertex
	const S = Math.max( xr * 2, y1 - y0, 0.5 ) * 1.04;
	const yb = y0 - S * 0.02;
	const scale = IMPOSTER_TILE / S;
	const X = ( x ) => tx + ( x + S * 0.5 ) * scale;
	const Y = ( y ) => ty + ( yb + S - y ) * scale;

	// faces: quads where the index pattern is a quad (a b c / a c d), triangles otherwise; sorted far to near
	const faces = [];
	for ( let k = 0; k < I.length; ) {

		const a = I[ k ], b = I[ k + 1 ], c = I[ k + 2 ];
		if ( k + 5 < I.length && I[ k + 3 ] === a && I[ k + 4 ] === c ) {

			const d = I[ k + 5 ];
			faces.push( { v: [ a, b, c, d ], z: ( sz[ a ] + sz[ b ] + sz[ c ] + sz[ d ] ) * 0.25 } );
			k += 6;

		} else {

			faces.push( { v: [ a, b, c ], z: ( sz[ a ] + sz[ b ] + sz[ c ] ) / 3 } );
			k += 3;

		}

	}
	faces.sort( ( p, q ) => p.z - q.z );

	const pts = [], uvs = [];
	for ( const f of faces ) {

		const v = f.v;
		pts.length = 0; uvs.length = 0;
		let textured = !! leaves, r = 0, g = 0, b = 0, nz = 0;
		for ( const i of v ) {

			pts.push( [ X( sx[ i ] ), Y( sy[ i ] ) ] );
			uvs.push( [ UV[ i * 2 ], UV[ i * 2 + 1 ] ] );
			if ( UV[ i * 2 ] > 1.5 ) textured = false;
			r += C[ i * 3 ]; g += C[ i * 3 + 1 ]; b += C[ i * 3 + 2 ];
			nz += N[ i * 3 + 2 ];

		}
		const m = 1 / v.length;
		r *= m; g *= m; b *= m; nz *= m;
		// skip faces too small to show in the tile
		let area = 0;
		for ( let i = 1; i + 1 < pts.length; i ++ ) area += Math.abs( ( pts[ i ][ 0 ] - pts[ 0 ][ 0 ] ) * ( pts[ i + 1 ][ 1 ] - pts[ 0 ][ 1 ] ) - ( pts[ i + 1 ][ 0 ] - pts[ 0 ][ 0 ] ) * ( pts[ i ][ 1 ] - pts[ 0 ][ 1 ] ) );
		if ( area < 0.4 ) continue;
		if ( textured ) {

			drawTextured( ctx, leaves.get( Math.min( r, 1 ), Math.min( g, 1 ), Math.min( b, 1 ) ), pts, uvs );

		} else {

			// a little form: faces turned toward the viewer are brighter (the material lights the card as a whole)
			const k = 0.78 + 0.22 * Math.max( 0, nz );
			fillFlat( ctx, pts, Math.min( 1, r * k ), Math.min( 1, g * k ), Math.min( 1, b * k ) );

		}

	}

	return { S, yb };

}

// entries: [ { key, builder, leafCanvas } ]. Returns { texture, tiles: Map key -> { u0, v0, u1, v1, S, yb } }.
export function bakeImposterAtlas( entries ) {

	const rows = Math.max( 1, Math.ceil( entries.length / COLS ) );
	const canvas = document.createElement( 'canvas' );
	canvas.width = COLS * IMPOSTER_TILE;
	canvas.height = rows * IMPOSTER_TILE;
	const ctx = canvas.getContext( '2d' );
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = 'medium';
	const tinted = new Map();
	const tiles = new Map();
	entries.forEach( ( e, i ) => {

		const col = i % COLS, row = ( i / COLS ) | 0;
		const tx = col * IMPOSTER_TILE, ty = row * IMPOSTER_TILE;
		let leaves = null;
		if ( e.leafCanvas ) {

			leaves = tinted.get( e.leafCanvas );
			if ( ! leaves ) tinted.set( e.leafCanvas, leaves = new TintedLeaves( e.leafCanvas ) );

		}
		const t = bakeTile( ctx, tx, ty, e.builder, leaves );
		if ( ! t ) return;
		// half a texel in from the tile's edge: no bleeding from the neighbours in the mips
		const pad = 1.5;
		tiles.set( e.key, {
			u0: ( tx + pad ) / canvas.width, v0: ( ty + pad ) / canvas.height,
			u1: ( tx + IMPOSTER_TILE - pad ) / canvas.width, v1: ( ty + IMPOSTER_TILE - pad ) / canvas.height,
			S: t.S, yb: t.yb,
		} );

	} );
	const texture = canvasToTexture( canvas, 'floraImposterAtlas' );
	return { texture, tiles };

}

// The card: one quad in the flora builder's record shape (pos / nor / uv / col / flora / idx), x across, y up, at a
// scale of one. flora.w carries a sway weight (0 at the root, 1 at the crown).
export function buildImposterCard( tile ) {

	const S = tile.S, yb = tile.yb;
	const pos = [], nor = [], uv = [], col = [], flora = [], idx = [];
	const push = ( x, y, u, v, w ) => {

		pos.push( x, y, 0 );
		nor.push( 0, 0, 1 );
		uv.push( u, v );
		col.push( 1, 1, 1 );
		flora.push( 0, 0, 0, w );

	};
	push( - S * 0.5, yb, tile.u0, tile.v1, 0 );
	push( S * 0.5, yb, tile.u1, tile.v1, 0 );
	push( S * 0.5, yb + S, tile.u1, tile.v0, 1 );
	push( - S * 0.5, yb + S, tile.u0, tile.v0, 1 );
	idx.push( 0, 1, 2, 0, 2, 3 );
	return { pos, nor, uv, col, flora, idx, imposter: true, S, yb };

}

// The imposter material: the flora instance record, the shared flora uniforms and the dither (FLORA_WGSL) from
// IslandFlora.js; its own vertex stage (the cylindrical billboard) and a short surface.
export function createImposterMaterial( { atlas, sharedModule, terrainGPU, fadeDist } ) {

	const texModule = new ShaderModule( {
		name: 'floraImposterTex',
		deps: [ commonModule ],
		bindings: { imposterTex: { texture: atlas } },
		code: `fn sampleImposter( uv: vec2f, gx: vec2f, gy: vec2f ) -> vec4f { return textureSampleGrad( imposterTex, smpLinearClamp, uv, gx, gy ); }`,
	} );
	const modules = [ sharedModule, texModule ];
	if ( terrainGPU && terrainGPU.sunModulationModule ) modules.push( terrainGPU.sunModulationModule );
	const mat = new Material( {
		name: 'FloraImposter',
		side: 'double',
		vertexColors: true,
		roughness: 0.7,
		alphaTest: 0.5,
		modules,
		uniforms: { fadeDist: [ 'f32', fadeDist ] },
		attributes: { aFlora: 'vec4f', aPosScale: 'vec4f', aQuat: 'vec4f', aColorScale: 'vec4f' },
		varyings: { vTint: 'vec3f', vLift: 'f32', vLodIn: 'f32' },
		vertex: /* wgsl */`
	let root = v.aPosScale.xyz;
	let scaleY = v.aPosScale.w;
	let scaleXZ = v.aColorScale.w;
	let toCam = floraParams.camPos - root;
	let dist = length( toCam );
	let fade = 1.0 - smoothstep( mat.fadeDist * 0.86, mat.fadeDist, dist );
	// the band this level fades in through (draw.params.yz), where the mid level fades out
	let lodIn = floraBand( draw.params.y, draw.params.z, dist );
	if ( fade <= 0.002 || lodIn <= 0.001 ) {
		v.useWorld = true;
		v.worldPos = vec3f( root.x, -9999.0, root.z );
		v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
		o.vTint = vec3f( 0.0 );
		o.vLift = 0.0;
		o.vLodIn = 0.0;
		return;
	}
	// the plant's own axis (a leaning palm leans as a card too); the card turns about it toward the eye
	let up = normalize( floraQuatRotate( v.aQuat, vec3f( 0.0, 1.0, 0.0 ) ) );
	var fwd = toCam - up * dot( toCam, up );
	let fl = length( fwd );
	fwd = select( vec3f( 0.0, 0.0, 1.0 ), fwd / max( fl, 1e-5 ), fl > 1e-4 );
	let right = normalize( cross( up, fwd ) );
	// a breath of wind in the crown (the mid level sways in full; here only the top of the card drifts)
	let worldCoord = root.xz + floraParams.worldOffset;
	let gust = floraVnoise( worldCoord * 0.030 - floraParams.gustOffset * 0.045 );
	let phase = floraParams.time * ( 1.45 + floraParams.windAmt * 0.65 ) + dot( worldCoord, vec2f( 0.18, 0.13 ) );
	let amp = ( 0.32 + floraParams.windAmt * 1.30 ) * v.aFlora.w * scaleY * 0.5;
	let wd = floraParams.windDir;
	let dispXZ = wd * ( 0.38 + gust * 1.05 + sin( phase ) * 0.34 ) * amp;
	var worldP = root + right * ( v.position.x * scaleXZ * fade ) + up * ( v.position.y * scaleY * fade );
	worldP.x += dispXZ.x;
	worldP.z += dispXZ.y;
	v.useWorld = true;
	v.worldPos = worldP;
	// lit like a rounded crown: toward the eye and the sky
	v.worldNormal = normalize( fwd * 0.6 + up * 0.55 + vec3f( 0.0, 0.3, 0.0 ) );
	o.vTint = v.aColorScale.rgb;
	o.vLift = max( v.position.y * scaleY, 0.0 );
	o.vLodIn = lodIn;
`,
		surface: /* wgsl */`
	let tex = sampleImposter( in.uv, dpdx( in.uv ), dpdy( in.uv ) );
	// coverage kept through the mip chain: the alpha edge sharpened by its own footprint (Wyman), so a distant
	// crown does not thin to nothing as its mips average with the gaps between the leaves
	let aw = max( fwidth( tex.a ), 1e-4 );
	s.alpha = clamp( ( tex.a - 0.40 ) / aw + 0.5, 0.0, 1.0 );
	s.albedo = in.vs.vTint * tex.rgb * 1.08;
	s.roughness = 0.6;
	s.translucency = s.albedo * vec3f( 1.18, 1.22, 0.46 ) * 0.26;
	s.ao = mix( 0.62, 1.0, smoothstep( 0.0, 2.6, in.vs.vLift ) );
	if ( in.vs.vLodIn < 0.999 ) {
		if ( ! ( floraBayer( in.pixel ) < in.vs.vLodIn ) ) { discard; }
	}
`,
	} );
	if ( terrainGPU && terrainGPU.sunModulationModule ) mat.defines.MATERIAL_SUN_MODULATION = 1;
	return mat;

}
