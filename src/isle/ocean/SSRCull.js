import { GPU, Texture, UniformBlock, ShaderModule, ComputeKernel } from '../engine/webgpu.js';
// Which reflected rays can hit anything at all?
//
// The water's screen-space reflection marches every reflected ray through the opaque depth copy: eleven steps,
// each a projection and a depth read at a far-apart place of the screen. Over open water all of that finds
// nothing, for nearly every pixel of the sea, every frame: there is no land, hull or tree for the ray to run
// into. This answers the question first, exactly, for two texel reads.
//
// The march reports a hit only where its ray point lies BEHIND the opaque scene at some pixel. A scene point in
// front of a ray point, on the same line of sight, is no lower than the lower of the eye and that ray point.
// So if nothing the screen shows, in the columns the ray crosses and from the top of the screen down to the ray's
// lowest row, stands higher than min( eye height, the lowest height the ray reaches ), the march cannot find a
// hit and need not run: its result is known to be "nothing" (the seabed seen through the water is below the
// surface the ray left from; the sky is no surface at all). Wherever something does stand higher — an island on
// the horizon, the boat, the beach curving round, a sea stack — the march runs exactly as before. Nothing is
// approximated: a skipped ray is one the march would have returned zero weight for.
//
// Built once a frame from the opaque depth copy, in one compute pass:
//   tiles  256 x 256, r32float: the highest opaque world height in each tile of `tile` x `tile` pixels
//          (the sky counts as nothing: -60000)
//   atlas  the same per column, as a running maximum down the rows — atlas( x, y ) = the highest point in tile
//          column x from the top row down to row y — and with its columns halved seven times (level l holds the
//          maximum of 2^l columns), the levels side by side: level l starts at column 512 - ( 512 >> l ).
//          A ray's columns then fit two texels of one level.
//
// WGSL (`sceneTop.module`): fn sceneTopAbove( uv0: vec2f, uv1: vec2f, tile: f32 ) -> f32
//   the highest opaque point on screen in the columns between uv0.x and uv1.x (screen uv, any order), from the
//   top of the screen down to the lower of the two. `tile`: SceneTop.tile, in pixels.
const TILES = 256;
const ATLAS_W = 2 * TILES;
const NONE = '-60000.0';
export class SceneTop {
	// depth: () => the opaque depth copy (a depth32float Texture, reversed Z; since the isle13 perf
	// follow-up it lives at HALF the scene's resolution — the tile kernel below converts between the
	// copy's texels and the screen's pixels, everything else here works in screen pixels throughout)
	constructor( { depth } ) {
		this.depth = depth;
		this.tile = 8;
		// false where the screen is too large for the tile grid (over 8192 px): the march then runs for every ray
		this.valid = true;
		this.tiles = new Texture( { label: 'sceneTopTiles', width: TILES, height: TILES, format: 'r32float', usage: [ 'sample', 'storage' ] } );
		this.atlas = new Texture( { label: 'sceneTopAtlas', width: ATLAS_W, height: TILES, format: 'r32float', usage: [ 'sample', 'storage' ] } );
		this.params = new UniformBlock( 'SceneTopParams', {
			tile: [ 'u32', 8 ], // pixels per tile side
			cols: [ 'u32', 1 ], // tiles the screen covers
			rows: [ 'u32', 1 ],
			pad0: [ 'u32', 0 ],
		}, { label: 'sceneTop' } );
		// the highest world height among a tile's pixels: y of ( invViewProj * ndc ) / w, the two rows that give it
		this.tileKernel = new ComputeKernel( {
			label: 'Scene Top Tiles',
			bindings: {
				sceneTopP: { uniform: this.params },
				sceneTopDepth: { texture: () => this.depth(), sampleType: 'unfilterable-float' },
				sceneTopTilesOut: { storageTexture: this.tiles, access: 'write' },
			},
			workgroupSize: [ 8, 8, 1 ],
			code: /* wgsl */`
@compute @workgroup_size( WG_X, WG_Y, WG_Z )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	if ( gid.x >= ${ TILES }u || gid.y >= ${ TILES }u ) { return; }
	let T = sceneTopP.tile;
	// tiles are counted in SCREEN pixels (update() is handed the scene's size, and sceneTopAbove
	// maps screen uv by frame.resolution), but the depth copy may be smaller than the screen — it
	// is half the size since the isle13 perf follow-up. So the tile's screen-pixel block is first
	// mapped to the copy texels that overlap it (floor/ceil: a texel the tile only touches still
	// counts, erring toward marching), and each texel is unprojected with the NDC of its OWN centre
	// in the copy — the ray the march itself will read that texel through. (At a full-size copy
	// ratio is 1 and this is exactly the old loop.)
	let size = vec2u( textureDimensions( sceneTopDepth ) );
	let screen = vec2u( frame.resolution );
	let p0 = gid.xy * T;
	var top = ${ NONE };
	if ( p0.x < screen.x && p0.y < screen.y ) {
		let p1 = min( p0 + vec2u( T ), screen );
		let ratio = vec2f( size ) * frame.invResolution;
		let d0 = vec2u( floor( vec2f( p0 ) * ratio ) );
		let d1 = min( vec2u( ceil( vec2f( p1 ) * ratio ) ), size );
		let invSize = 1.0 / vec2f( size );
		let M = frame.invViewProj;
		for ( var y = d0.y; y < d1.y; y++ ) {
			let ny = 1.0 - ( f32( y ) + 0.5 ) * invSize.y * 2.0;
			for ( var x = d0.x; x < d1.x; x++ ) {
				let d = textureLoad( sceneTopDepth, vec2u( x, y ), 0 ).x;
				// (reversed Z: 0 is the sky)
				if ( d > 0.0 ) {
					let nx = ( f32( x ) + 0.5 ) * invSize.x * 2.0 - 1.0;
					let wy = M[ 0 ][ 1 ] * nx + M[ 1 ][ 1 ] * ny + M[ 2 ][ 1 ] * d + M[ 3 ][ 1 ];
					let ww = M[ 0 ][ 3 ] * nx + M[ 1 ][ 3 ] * ny + M[ 2 ][ 3 ] * d + M[ 3 ][ 3 ];
					top = max( top, wy / ww );
				}
			}
		}
	}
	textureStore( sceneTopTilesOut, gid.xy, vec4f( top, 0.0, 0.0, 1.0 ) );
}`,
		} );
		// one thread per atlas column: the running maximum down the rows of the 2^l tile columns it stands for
		this.atlasKernel = new ComputeKernel( {
			label: 'Scene Top Atlas',
			bindings: {
				sceneTopP: { uniform: this.params },
				sceneTopTilesIn: { texture: this.tiles, sampleType: 'unfilterable-float' },
				sceneTopAtlasOut: { storageTexture: this.atlas, access: 'write' },
			},
			workgroupSize: [ 64, 1, 1 ],
			code: /* wgsl */`
@compute @workgroup_size( WG_X, WG_Y, WG_Z )
fn main( @builtin( global_invocation_id ) gid: vec3u ) {
	let ax = gid.x;
	if ( ax >= ${ ATLAS_W - 2 }u ) { return; }
	// level l holds columns [ 512 - ( 512 >> l ), 512 - ( 512 >> ( l + 1 ) ) )
	let l = countLeadingZeros( ${ ATLAS_W - 1 }u - ax ) - 23u;
	let x = ax - ( ${ ATLAS_W }u - ( ${ ATLAS_W }u >> l ) );
	let c0 = x << l;
	let c1 = min( ( x + 1u ) << l, sceneTopP.cols );
	var acc = ${ NONE };
	for ( var y = 0u; y < sceneTopP.rows; y++ ) {
		for ( var c = c0; c < c1; c++ ) { acc = max( acc, textureLoad( sceneTopTilesIn, vec2u( c, y ), 0 ).x ); }
		textureStore( sceneTopAtlasOut, vec2u( ax, y ), vec4f( acc, 0.0, 0.0, 1.0 ) );
	}
}`,
		} );
		this.module = new ShaderModule( {
			name: 'sceneTop',
			bindings: { sceneTopAtlas: { texture: this.atlas, sampleType: 'unfilterable-float' } },
			code: /* wgsl */`
fn sceneTopAbove( uv0: vec2f, uv1: vec2f, tile: f32 ) -> f32 {
	let tiles = frame.resolution / tile;
	let lo = clamp( min( uv0, uv1 ), vec2f( 0.0 ), vec2f( 1.0 ) ) * tiles;
	let hi = clamp( max( uv0, uv1 ), vec2f( 0.0 ), vec2f( 1.0 ) ) * tiles;
	let last = vec2i( ceil( tiles ) ) - vec2i( 1 );
	let row = min( i32( hi.y ), last.y );
	// the level whose texels are at least as wide as the box: its columns then lie in two neighbouring texels
	let L = u32( clamp( ceil( log2( max( hi.x - lo.x, 1.0 ) ) + 0.01 ), 0.0, 7.0 ) );
	let a = min( i32( lo.x ), last.x ) >> L;
	let b = min( i32( hi.x ), last.x ) >> L;
	let off = i32( ${ ATLAS_W }u - ( ${ ATLAS_W }u >> L ) );
	return max( textureLoad( sceneTopAtlas, vec2i( off + a, row ), 0 ).x, textureLoad( sceneTopAtlas, vec2i( off + b, row ), 0 ).x );
}
`,
		} );
	}
	// width, height: the scene's size in pixels. The depth copy may be smaller (half size since the
	// isle13 perf follow-up); the tile kernel converts. Records its two dispatches into the frame.
	update( width, height ) {
		const m = Math.max( width, height );
		const tile = m <= 8 * TILES ? 8 : m <= 16 * TILES ? 16 : 32;
		this.tile = tile;
		this.valid = m <= 32 * TILES;
		if ( ! this.valid ) return;
		const cols = Math.ceil( width / tile ), rows = Math.ceil( height / tile );
		const P = this.params.fields;
		P.tile.value = tile;
		P.cols.value = cols;
		P.rows.value = rows;
		GPU.computePass( 'Scene top', ( pass ) => {
			this.tileKernel.dispatch( [ Math.ceil( cols / 8 ), Math.ceil( rows / 8 ), 1 ], { pass } );
			this.atlasKernel.dispatch( [ ATLAS_W / 64, 1, 1 ], { pass } );
		} );
	}
}
