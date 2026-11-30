// Regression test (no GPU): the water's reflection culling (src/isle/ocean/SSRCull.js + _waterSSRMayHit in
// WaterMaterial.js) never leaves out a ray the reflection march could have found a hit for.   node tools/test-ssr-cull.mjs
//
// A line-for-line port of the WGSL: the march (_waterSSR's search loop), the test that decides whether to run it
// (_waterSSRMayHit), and the structure that test reads (the tile maxima and the column atlas the two compute kernels
// build from the opaque depth copy). Run over synthetic scenes — open sea, shelving beaches with the sand in view,
// islands near and on the horizon, sea stacks, floating hulls — from eye heights between a swimmer's and a hilltop's,
// with reflected rays of every tilt. For every ray: if the test says "nothing to hit", no sample of the march may lie
// behind the opaque scene ("WRONG 0"); and no sample may lie past the reach the test assumed.
import { PerspectiveCamera } from '../src/isle/engine/scene/Camera.js';
import { Matrix4 } from '../src/isle/engine/math/index.js';
const SEA = 0, NONE = - 60000, TILES = 256, ATLAS_W = 512;
let seed = 987654321;
const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
const gauss = () => Math.sqrt( - 2 * Math.log( rnd() + 1e-12 ) ) * Math.cos( 6.2831853 * rnd() );
const mul = ( e, v ) => [ 0, 1, 2, 3 ].map( ( r ) => e[ r ] * v[ 0 ] + e[ 4 + r ] * v[ 1 ] + e[ 8 + r ] * v[ 2 ] + e[ 12 + r ] * v[ 3 ] );
const norm = ( v ) => { const l = Math.hypot( ...v ); return v.map( ( x ) => x / l ); };
const clamp = ( x, a, b ) => Math.min( Math.max( x, a ), b );
function scenario( label, { W, H, fov, eyeY, pitch, yaw = 0.3, ground, spheres = [] } ) {
	const cam = new PerspectiveCamera( fov, W / H, 0.1, 60000 );
	cam.position.set( 3.7, eyeY, - 2.2 );
	cam.rotation.set( pitch, yaw, 0, 'YXZ' );
	cam.updateMatrixWorld( true );
	cam.updateProjectionMatrix();
	cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
	const P = cam.projectionMatrix.elements, V = cam.matrixWorldInverse.elements;
	const VP = new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
	const iVP = VP.clone().invert().elements, iP = cam.projectionMatrix.clone().invert().elements;
	const eye = [ cam.position.x, cam.position.y, cam.position.z ];
	const frame = { resolution: [ W, H ], invResolution: [ 1 / W, 1 / H ], p00: P[ 0 ], p11: P[ 5 ], camY: eye[ 1 ] };
	const viewDepth = ( d ) => { const v = mul( iP, [ 0, 0, d, 1 ] ); return - v[ 2 ] / v[ 3 ]; };
	{ // reversed depth, as the engine renders: 1 at the near plane, 0 at the far one
		const a = mul( VP.elements, [ ...eye.map( ( x, i ) => x + [ 0, 0, 0 ][ i ] ), 1 ] );
		if ( ! ( viewDepth( 0.9 ) < viewDepth( 0.1 ) ) || a.length !== 4 ) throw new Error( 'the camera does not render with reversed depth' );
	}
	// ---- the opaque depth copy: every pixel's line of sight against the ground and the spheres
	const depth = new Float32Array( W * H );
	const rayOf = ( x, y ) => { const p = mul( iVP, [ ( x + 0.5 ) / W * 2 - 1, 1 - ( y + 0.5 ) / H * 2, 0.5, 1 ] ); return norm( [ p[ 0 ] / p[ 3 ] - eye[ 0 ], p[ 1 ] / p[ 3 ] - eye[ 1 ], p[ 2 ] / p[ 3 ] - eye[ 2 ] ] ); };
	for ( let y = 0; y < H; y ++ ) for ( let x = 0; x < W; x ++ ) {
		const d = rayOf( x, y );
		let t = 0.05, hitT = Infinity, prev = 0;
		for ( let i = 0; i < 400 && t < 5000; i ++ ) {
			const g = eye[ 1 ] + d[ 1 ] * t - ground( eye[ 0 ] + d[ 0 ] * t, eye[ 2 ] + d[ 2 ] * t );
			if ( g < 0 ) { let a = prev, b = t; for ( let k = 0; k < 14; k ++ ) { const m = ( a + b ) / 2; if ( eye[ 1 ] + d[ 1 ] * m - ground( eye[ 0 ] + d[ 0 ] * m, eye[ 2 ] + d[ 2 ] * m ) < 0 ) b = m; else a = m; } hitT = b; break; }
			prev = t;
			t += clamp( g * 0.4, 0.03, 30 );
		}
		for ( const s of spheres ) {
			const oc = [ eye[ 0 ] - s.c[ 0 ], eye[ 1 ] - s.c[ 1 ], eye[ 2 ] - s.c[ 2 ] ];
			const b = oc[ 0 ] * d[ 0 ] + oc[ 1 ] * d[ 1 ] + oc[ 2 ] * d[ 2 ], c = oc[ 0 ] * oc[ 0 ] + oc[ 1 ] * oc[ 1 ] + oc[ 2 ] * oc[ 2 ] - s.r * s.r;
			const q = b * b - c;
			if ( q > 0 && - b - Math.sqrt( q ) > 0.1 ) hitT = Math.min( hitT, - b - Math.sqrt( q ) );
		}
		if ( hitT < Infinity ) { const c = mul( VP.elements, [ eye[ 0 ] + d[ 0 ] * hitT, eye[ 1 ] + d[ 1 ] * hitT, eye[ 2 ] + d[ 2 ] * hitT, 1 ] ); depth[ y * W + x ] = Math.max( c[ 2 ] / c[ 3 ], 1e-9 ); }
	}
	// ---- SSRCull.js: 'Scene Top Tiles' and 'Scene Top Atlas'
	const m = Math.max( W, H ), tile = m <= 8 * TILES ? 8 : m <= 16 * TILES ? 16 : 32;
	const cols = Math.ceil( W / tile ), rows = Math.ceil( H / tile );
	const tiles = new Float32Array( TILES * TILES ).fill( NONE );
	for ( let ty = 0; ty < rows; ty ++ ) for ( let tx = 0; tx < cols; tx ++ ) {
		let top = NONE;
		for ( let y = ty * tile; y < Math.min( ( ty + 1 ) * tile, H ); y ++ ) for ( let x = tx * tile; x < Math.min( ( tx + 1 ) * tile, W ); x ++ ) {
			const d = depth[ y * W + x ];
			if ( d > 0 ) {
				const nx = ( x + 0.5 ) / W * 2 - 1, ny = 1 - ( y + 0.5 ) / H * 2;
				const wy = iVP[ 1 ] * nx + iVP[ 5 ] * ny + iVP[ 9 ] * d + iVP[ 13 ], ww = iVP[ 3 ] * nx + iVP[ 7 ] * ny + iVP[ 11 ] * d + iVP[ 15 ];
				top = Math.max( top, Math.fround( wy / ww ) );
			}
		}
		tiles[ ty * TILES + tx ] = top;
	}
	const atlas = new Float32Array( ATLAS_W * TILES ).fill( NONE );
	for ( let ax = 0; ax < ATLAS_W - 2; ax ++ ) {
		const l = Math.clz32( ATLAS_W - 1 - ax ) - 23, x = ax - ( ATLAS_W - ( ATLAS_W >> l ) );
		const c0 = x << l, c1 = Math.min( ( x + 1 ) << l, cols );
		let acc = NONE;
		for ( let y = 0; y < rows; y ++ ) { for ( let c = c0; c < c1; c ++ ) acc = Math.max( acc, tiles[ y * TILES + c ] ); atlas[ y * ATLAS_W + ax ] = acc; }
	}
	const sceneTopAbove = ( uv0, uv1 ) => {
		const tl = [ W / tile, H / tile ];
		const lo = [ 0, 1 ].map( ( i ) => clamp( Math.min( uv0[ i ], uv1[ i ] ), 0, 1 ) * tl[ i ] ), hi = [ 0, 1 ].map( ( i ) => clamp( Math.max( uv0[ i ], uv1[ i ] ), 0, 1 ) * tl[ i ] );
		const last = [ Math.ceil( tl[ 0 ] ) - 1, Math.ceil( tl[ 1 ] ) - 1 ];
		const row = Math.min( Math.trunc( hi[ 1 ] ), last[ 1 ] );
		const L = clamp( Math.ceil( Math.log2( Math.max( hi[ 0 ] - lo[ 0 ], 1 ) ) + 0.01 ), 0, 7 );
		const a = Math.min( Math.trunc( lo[ 0 ] ), last[ 0 ] ) >> L, b = Math.min( Math.trunc( hi[ 0 ] ), last[ 0 ] ) >> L;
		const off = ATLAS_W - ( ATLAS_W >> L );
		return Math.max( atlas[ row * ATLAS_W + off + a ], atlas[ row * ATLAS_W + off + b ] );
	};
	// ---- WaterMaterial.js helpers
	const project = ( p ) => { const c = mul( P, [ p[ 0 ], p[ 1 ], p[ 2 ], 1 ] ); const w = Math.max( c[ 3 ], 1e-4 ); return [ c[ 0 ] / w * 0.5 + 0.5, c[ 1 ] / w * - 0.5 + 0.5 ]; };
	const sceneZAt = ( uv ) => - viewDepth( depth[ Math.trunc( clamp( uv[ 1 ], 0, 0.9999 ) * H ) * W + Math.trunc( clamp( uv[ 0 ], 0, 0.9999 ) * W ) ] );
	const mayHit = ( posV, Rv, y0, ry ) => {
		const s = Math.max( - posV[ 2 ] / 60, 1 );
		let tEnd = Math.min( 122.2 * s, 442 + 0.145 * s );
		if ( ry < 0 ) tEnd = Math.min( tEnd, 1.7 * Math.max( ( y0 - SEA + 0.2 ) / - ry, 0 ) + 0.15 * s + 0.01 );
		if ( Rv[ 2 ] > 0 ) tEnd = Math.min( tEnd, ( - 0.1 - posV[ 2 ] ) / Rv[ 2 ] + 0.01 );
		tEnd = Math.max( tEnd, 0 );
		const pE = posV.map( ( x, i ) => x + Rv[ i ] * tEnd );
		const px = frame.invResolution[ 0 ] / frame.p00 + frame.invResolution[ 1 ] / frame.p11;
		const low = Math.min( y0 + posV[ 2 ] * px, y0 + ry * tEnd + pE[ 2 ] * px );
		const zFar = Math.max( - posV[ 2 ], - pE[ 2 ] );
		const limit = Math.min( frame.camY, low ) - ( 0.02 + zFar * 2e-4 );
		return { may: ! ( sceneTopAbove( project( posV ), project( pE ) ) < limit ), tEnd };
	};
	// the march's search loop: behind = a sample lay behind the opaque scene (what a hit needs), reach = its last sample
	const march = ( posV, Rv, y0, ry ) => {
		const stepScale = Math.max( - posV[ 2 ] / 60, 1 );
		let t = 0.15 * stepScale, dt = 0.25 * stepScale, prevT = 0, behind = false, hit = false, reach = 0;
		for ( let i = 0; i < 11; i ++ ) {
			prevT = t;
			if ( prevT >= 260 || ( ry <= 0 && y0 + ry * prevT < SEA - 0.2 ) ) break;
			t += dt; dt *= 1.7;
			const p = posV.map( ( x, k ) => x + Rv[ k ] * t );
			const uv = project( p );
			if ( uv[ 0 ] < 0 || uv[ 0 ] > 1 || uv[ 1 ] < 0 || uv[ 1 ] > 1 || p[ 2 ] > - 0.1 ) break;
			reach = t;
			const sz = sceneZAt( uv );
			if ( p[ 2 ] < sz ) behind = true;
			if ( p[ 2 ] < sz && sz - p[ 2 ] < Math.max( dt * 1.3, Math.max( t * 0.08, 0.3 ) ) ) { hit = true; break; }
		}
		return { behind, hit, reach };
	};
	// ---- reflected rays off the sea, from every visible water pixel
	let rays = 0, skipped = 0, hits = 0, wrong = 0, overreach = 0;
	for ( let y = 0; y < H; y += 2 ) for ( let x = ( y >> 1 ) % 2; x < W; x += 2 ) {
		const d = rayOf( x, y );
		for ( let rep = 0; rep < 2; rep ++ ) {
			const y0 = SEA + ( rnd() - 0.5 ) * ( rep ? 1.6 : 0.5 ); // the wave's height here
			if ( d[ 1 ] >= - 1e-3 || eye[ 1 ] <= y0 ) continue;
			const tw = ( y0 - eye[ 1 ] ) / d[ 1 ];
			const pos = [ eye[ 0 ] + d[ 0 ] * tw, y0, eye[ 2 ] + d[ 2 ] * tw ];
			const posV = mul( V, [ ...pos, 1 ] ).slice( 0, 3 );
			const od = depth[ y * W + x ];
			if ( od > 0 && viewDepth( od ) < - posV[ 2 ] ) continue; // the ground hides the water here
			const k = rep ? 0.45 : 0.15;
			const N = norm( [ gauss() * k, 1, gauss() * k ] );
			const NdV = - ( N[ 0 ] * d[ 0 ] + N[ 1 ] * d[ 1 ] + N[ 2 ] * d[ 2 ] );
			if ( NdV <= 0 ) continue;
			const R = d.map( ( c, i ) => c + 2 * NdV * N[ i ] ); // reflect( - V, N ), V = - d
			if ( ! ( R[ 1 ] < 0.45 ) ) continue;
			const Rv = norm( [ 0, 1, 2 ].map( ( r ) => V[ r ] * R[ 0 ] + V[ 4 + r ] * R[ 1 ] + V[ 8 + r ] * R[ 2 ] ) );
			if ( ! ( Rv[ 2 ] < 0.5 ) ) continue;
			const mres = march( posV, Rv, pos[ 1 ], R[ 1 ] ), c = mayHit( posV, Rv, pos[ 1 ], R[ 1 ] );
			rays ++;
			if ( mres.hit ) hits ++;
			if ( mres.reach > c.tEnd ) overreach ++;
			if ( ! c.may ) { skipped ++; if ( mres.behind || mres.hit ) wrong ++; }
		}
	}
	console.log( label.padEnd( 44 ), `${ W }x${ H }`.padStart( 9 ), '| rays', String( rays ).padStart( 6 ), '| march finds a hit', ( 100 * hits / rays ).toFixed( 1 ).padStart( 5 ) + '%', '| march skipped', ( 100 * skipped / rays ).toFixed( 1 ).padStart( 5 ) + '%', '| past reach', overreach, '| WRONG', wrong );
	return wrong + overreach;
}
const flat = ( d ) => () => - d;
const beach = ( slope, top ) => ( x, z ) => top - slope * ( z + 6 ) + Math.sin( x * 0.21 ) * 0.25 + Math.sin( z * 0.9 + x * 0.3 ) * 0.03; // sand behind and beside the eye, shelving out to sea
const isle = ( base, ix, iz, r, h ) => ( x, z ) => base + h * Math.exp( - ( ( x - ix ) ** 2 + ( z - iz ) ** 2 ) / ( r * r ) );
const stacks = ( base, list ) => ( x, z ) => list.reduce( ( a, s ) => Math.max( a, s[ 3 ] - Math.hypot( x - s[ 0 ], z - s[ 1 ] ) * s[ 2 ] ), base );
const fwd = ( dist, side = 0, yaw = 0.3 ) => [ 3.7 - Math.sin( yaw ) * dist + Math.cos( yaw ) * side, - 2.2 - Math.cos( yaw ) * dist - Math.sin( yaw ) * side ];
let bad = 0;
bad += scenario( 'open sea, deep', { W: 640, H: 360, fov: 62, eyeY: 2, pitch: - 0.05, ground: flat( 40 ) } );
bad += scenario( 'open sea, looking down from a mast', { W: 640, H: 360, fov: 62, eyeY: 12, pitch: - 0.6, ground: flat( 25 ) } );
bad += scenario( 'open sea over a 30 cm shoal', { W: 640, H: 360, fov: 62, eyeY: 1.7, pitch: - 0.1, ground: flat( 0.3 ) } );
bad += scenario( 'beach, looking out to sea', { W: 640, H: 360, fov: 62, eyeY: 3, pitch: - 0.08, yaw: Math.PI, ground: beach( 0.066, 1.4 ) } );
bad += scenario( 'beach, along the shore (sand in view)', { W: 640, H: 360, fov: 62, eyeY: 3, pitch: - 0.12, yaw: Math.PI / 2, ground: beach( 0.066, 1.4 ) } );
bad += scenario( 'beach, portrait phone', { W: 390, H: 844, fov: 62, eyeY: 3, pitch: - 0.2, yaw: Math.PI * 0.8, ground: beach( 0.05, 1.2 ) } );
{ const [ ix, iz ] = fwd( 420 ); bad += scenario( 'island on the horizon (420 m)', { W: 640, H: 360, fov: 62, eyeY: 2, pitch: - 0.03, ground: isle( - 30, ix, iz, 90, 75 ) } ); }
{ const [ ix, iz ] = fwd( 120, 40 ); bad += scenario( 'island near (120 m), half the view', { W: 640, H: 360, fov: 62, eyeY: 2.2, pitch: - 0.04, ground: isle( - 12, ix, iz, 60, 50 ) } ); }
{ const [ ix, iz ] = fwd( 22 ); const st = ( e0, e1, v ) => { const t = clamp( ( v - e0 ) / ( e1 - e0 ), 0, 1 ); return t * t * ( 3 - 2 * t ); }; bad += scenario( 'cove: land all round the water', { W: 640, H: 360, fov: 62, eyeY: 1.8, pitch: - 0.1, ground: ( x, z ) => - 3 + 34 * st( 38, 75, Math.hypot( x - ix, z - iz ) ) } ); }
{ const s = [ 12, 30, 55, 90 ].map( ( dd, i ) => [ ...fwd( dd, ( i % 2 ? 1 : - 1 ) * ( 3 + i * 2 ) ), 2.5, 4 + i * 3 ] ); bad += scenario( 'sea stacks', { W: 640, H: 360, fov: 62, eyeY: 2, pitch: - 0.06, ground: stacks( - 8, s ) } ); }
{ const [ bx, bz ] = fwd( 9, 1.5 ); bad += scenario( 'a hull afloat 9 m off', { W: 640, H: 360, fov: 62, eyeY: 1.7, pitch: - 0.12, ground: flat( 15 ), spheres: [ { c: [ bx, 0.4, bz ], r: 1.6 } ] } ); }
{ const [ bx, bz ] = fwd( 3, 0 ); bad += scenario( 'standing in a boat (hull under the eye)', { W: 640, H: 360, fov: 62, eyeY: 2.4, pitch: - 0.5, ground: flat( 20 ), spheres: [ { c: [ bx, - 0.2, bz ], r: 2.2 } ] } ); }
bad += scenario( 'swimmer, eye 15 cm over the water', { W: 640, H: 360, fov: 62, eyeY: 0.15, pitch: 0.02, ground: ( x, z ) => - 1.2 + Math.max( 0, 0.1 * ( ( 3.7 - x ) * Math.sin( 0.3 ) + ( - 2.2 - z ) * Math.cos( 0.3 ) - 15 ) ) } );
{ const [ ix, iz ] = fwd( 300, 120 ); bad += scenario( 'hilltop, 60 m up', { W: 640, H: 360, fov: 62, eyeY: 60, pitch: - 0.35, ground: isle( - 20, ix, iz, 80, 40 ) } ); }
{ const [ ix, iz ] = fwd( 200 ); bad += scenario( 'large screen (tiles of 16 px)', { W: 2560, H: 1080, fov: 62, eyeY: 2, pitch: - 0.05, ground: isle( - 30, ix, iz, 50, 30 ) } ); }
console.log( bad ? `FAILED: ${ bad } rays left out wrongly` : 'ok: no ray the march could have found a hit for was left out' );
process.exit( bad ? 1 : 0 );

