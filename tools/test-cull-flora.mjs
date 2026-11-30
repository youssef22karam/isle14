// Regression test (no GPU): IslandFlora's buffers hold exactly what the three-level rule asks for (every instance in
// the level(s) its own distance from the eye selects, both levels through a hand-over band, overflow to the next
// level), spans tile them, shadow tails mirror the near layers, and no pass leaves a visible cell undrawn.
//   node tools/test-cull-flora.mjs
globalThis.window = globalThis.window || { matchMedia: () => ( { matches: false } ), devicePixelRatio: 1, addEventListener() {} };
const REC = 12;
let seed = 99; const rnd = () => ( seed = ( seed * 1664525 + 1013904223 ) >>> 0 ) / 4294967296;
let IslandFlora, CellCull, PerspectiveCamera, Matrix4, Vector4;
try {
	( { IslandFlora } = await import( '../src/isle/vegetation/IslandFlora.js' ) );
	CellCull = await import( '../src/isle/vegetation/CellCull.js' );
	( { PerspectiveCamera } = await import( '../src/isle/engine/scene/Camera.js' ) );
	( { Matrix4, Vector4 } = await import( '../src/isle/engine/math/index.js' ) );
} catch ( e ) { console.log( 'IMPORT FAILED:', String( e && e.message ).slice( 0, 300 ) ); process.exit( 0 ); }

const mkLayer = ( cap, tail, set ) => ( { mesh: { visible: false, drawParams: [ 0, - 2, - 1, 1e9, 1e9 + 1 ] }, lod: null, allSpans: [], data: new Float32Array( ( cap + tail ) * REC ), capacity: cap, room: cap + tail, geometry: { instanceCount: 0 }, buffer: { updateRanges: [], needsUpdate: false }, n: 0, w: 0, tailN: 0, spans: [], tailSpans: [], runs: [], cells: set, twin: null, lodOf: null, gap: 2 } );
const block = ( n, cell = 64 ) => { const a = new Float32Array( n * REC ); for ( let i = 0; i < n; i ++ ) { a[ i * REC ] = rnd() * cell; a[ i * REC + 1 ] = rnd() * 8; a[ i * REC + 2 ] = rnd() * cell; a[ i * REC + 3 ] = 0.7 + rnd() * 0.8; a[ i * REC + 7 ] = 1; a[ i * REC + 8 ] = rnd(); a[ i * REC + 11 ] = 0.7 + rnd() * 0.8; } return a; };
const sortRecs = ( data, n ) => { const r = []; for ( let i = 0; i < n; i ++ ) r.push( Array.from( data.subarray( i * REC, i * REC + REC ) ).join( ',' ) ); return r.sort(); };

function run( kind ) {
	const macro = kind === 'macro';
	const CELL = macro ? 64 : 24;
	const tier = { macroRadius: 880, nearTree: 190, midTree: 420, microRadius: 195, nearUnder: 76, midUnder: 132 };
	const f = Object.create( IslandFlora.prototype );
	f.data = { offsetX: 4096, offsetZ: -2048 };
	f.tier = tier;
	f.cull = new CellCull.ViewCull();
	f.macroSet = new CellCull.CellSet(); f.microSet = new CellCull.CellSet();
	const set = macro ? f.macroSet : f.microSet;
	f.reach = {};
	const L = f.layers = {};
	f.chains = []; f.chainOf = {};
	const group = macro ? 'macro' : 'micro';
	// [ name, variants, shadow twin, imposter ]
	const pairs = macro
		? [ [ 'palm', 4, true, true ], [ 'tf', 3, true, true ], [ 'bl', 3, true, true ], [ 'ban', 3, true, true ], [ 'mg', 3, true, true ], [ 'cyp', 3, true, true ], [ 'snag', 2, false, true ] ]
		: [ [ 'shrub', 3, true, true ], [ 'fern', 3, false, true ], [ 'sedge', 2, false, false ], [ 'reed', 2, false, false ], [ 'lily', 2, false, false ] ];
	const srcKeys = [];
	for ( const [ name, count, twin, imp ] of pairs ) for ( let i = 0; i < count; i ++ ) {
		const nearCap = 60 + Math.floor( rnd() * 60 ), midCap = macro ? 220 : 120, impCap = macro ? 500 : 180; // tight: levels overflow into the next
		const near = L[ name + 'Near' + i ] = mkLayer( nearCap, 0, set ), mid = L[ name + 'Far' + i ] = mkLayer( midCap, twin ? nearCap : 0, set );
		if ( twin ) { near.twin = mid; mid.lodOf = near; }
		near.lod = { group, level: 0, hasImp: imp }; mid.lod = { group, level: 1, hasImp: imp };
		const chain = { src: name + i, near, mid, imp: null };
		if ( imp ) { const il = L[ name + 'Imp' + i ] = mkLayer( impCap, 0, set ); il.lod = { group, level: 2, hasImp: true }; chain.imp = il; }
		f.chains.push( chain ); f.chainOf[ name + i ] = chain;
		srcKeys.push( name + i ); f.reach[ name + i ] = 9;
	}
	const singles = macro ? [ 'mossNear0', 'mossNear1' ] : [ 'calamites0', 'calamites1', 'knees0', 'knees1', 'log0', 'log1', 'boulder0', 'boulder1', 'boulder2', 'coconut0' ];
	for ( const k of singles ) { L[ k ] = mkLayer( 70, 0, set ); const sk = k.replace( 'Near', '' ); srcKeys.push( sk ); f.reach[ sk ] = 3; }
	if ( ! macro ) for ( let i = 0; i < 3; i ++ ) {
		const near = L[ 'boulder' + i ], far = L[ 'boulderLod' + i ] = mkLayer( 70, 70, set ); near.twin = far; far.lodOf = near;
		near.lod = { group, level: 0, hasImp: false }; far.lod = { group, level: 1, hasImp: false };
		const chain = { src: 'boulder' + i, near, mid: far, imp: null }; f.chains.push( chain ); f.chainOf[ 'boulder' + i ] = chain;
	}
	f.macroKeys = Object.keys( L ).filter( ( k ) => L[ k ].cells === f.macroSet );
	f.microKeys = Object.keys( L ).filter( ( k ) => L[ k ].cells === f.microSet );
	// the cells round the eye
	const cells = new Map();
	const eyeV = { x: 4096 + 13.7, z: -2048 - 21.3 }; // virtual position of the eye
	const ccx = Math.floor( eyeV.x / CELL ), ccz = Math.floor( eyeV.z / CELL );
	const R = Math.ceil( ( ( macro ? tier.macroRadius : tier.microRadius ) + CELL ) / CELL );
	for ( let dz = - R - 1; dz <= R + 1; dz ++ ) for ( let dx = - R - 1; dx <= R + 1; dx ++ ) {
		if ( rnd() < 0.2 ) { cells.set( ( ccx + dx ) + ',' + ( ccz + dz ), { empty: true } ); continue; }
		const cell = { empty: false };
		for ( const k of srcKeys ) cell[ k ] = rnd() < 0.45 ? block( 1 + Math.floor( rnd() * ( macro ? 5 : 4 ) ), CELL ) : null;
		cells.set( ( ccx + dx ) + ',' + ( ccz + dz ), cell );
	}
	if ( macro ) { f.macroCells = cells; f._macroCX = ccx; f._macroCZ = ccz; } else { f.microCells = cells; f._microCX = ccx; f._microCZ = ccz; }

	// ---- the rule, written out plainly: nearest cell first; each instance to every level its distance (with the
	// relayout pad) selects, near -> mid -> imposter when a level is full
	const b = f._bands( group );
	const want = {}; for ( const k in L ) want[ k ] = [];
	const cnt = {}; for ( const k in L ) cnt[ k ] = 0;
	const refPut = ( key, rec, bx, bz ) => { const l = L[ key ]; if ( cnt[ key ] + 1 > l.capacity ) return false; cnt[ key ] ++; const r = new Float32Array( rec ); r[ 0 ] += bx; r[ 2 ] += bz; want[ key ].push( Array.from( r ).join( ',' ) ); return true; };
	const active = f._activeCells( cells, CELL, macro ? tier.macroRadius : tier.microRadius, ccx, ccz, eyeV.x, eyeV.z );
	const P = b.pad;
	for ( const c of active ) {
		const ex = eyeV.x - f.data.offsetX - c.bx, ez = eyeV.z - f.data.offsetZ - c.bz;
		const put = ( key, src ) => { if ( ! src || cnt[ key ] + src.length / REC > L[ key ].capacity ) return; for ( let i = 0; i < src.length; i += REC ) refPut( key, src.subarray( i, i + REC ), c.bx, c.bz ); };
		const chainPut = ( name, src ) => {
			if ( ! src ) return;
			const ch = f.chainOf[ name ], hasImp = !! ch.imp;
			const nk = Object.keys( L ).find( ( k ) => L[ k ] === ch.near ), mk = Object.keys( L ).find( ( k ) => L[ k ] === ch.mid ), ik = hasImp ? Object.keys( L ).find( ( k ) => L[ k ] === ch.imp ) : null;
			const mA = hasImp ? b.mA : Infinity, mB = hasImp ? b.mB : Infinity;
			const parts = [ [], [], [] ];
			for ( let i = 0; i < src.length; i += REC ) {
				const d = Math.hypot( src[ i ] - ex, src[ i + 2 ] - ez );
				const rec = src.subarray( i, i + REC );
				if ( d < b.nB + P ) parts[ 0 ].push( rec );
				if ( d >= b.nA - P && d < mB + P ) parts[ 1 ].push( rec );
				if ( d >= mA - P ) parts[ 2 ].push( rec );
			}
			// a part goes whole to the first level with room for all of it (as _take does per block)
			const place = ( recs, level ) => {
				if ( ! recs.length ) return;
				for ( const key of [ nk, mk, ik ].slice( level ) ) { if ( ! key ) continue; if ( cnt[ key ] + recs.length <= L[ key ].capacity ) { for ( const r of recs ) refPut( key, r, c.bx, c.bz ); return; } }
			};
			place( parts[ 0 ], 0 ); place( parts[ 1 ], 1 ); place( parts[ 2 ], 2 );
		};
		if ( macro ) {
			for ( let i = 0; i < 4; i ++ ) chainPut( 'palm' + i, c.cell[ 'palm' + i ] );
			for ( let i = 0; i < 3; i ++ ) for ( const s of [ 'tf', 'bl', 'ban', 'mg', 'cyp' ] ) chainPut( s + i, c.cell[ s + i ] );
			for ( let i = 0; i < 2; i ++ ) { chainPut( 'snag' + i, c.cell[ 'snag' + i ] ); if ( c.dist < b.nB ) put( 'mossNear' + i, c.cell[ 'moss' + i ] ); }
		} else {
			for ( let i = 0; i < 3; i ++ ) { chainPut( 'shrub' + i, c.cell[ 'shrub' + i ] ); chainPut( 'fern' + i, c.cell[ 'fern' + i ] ); chainPut( 'boulder' + i, c.cell[ 'boulder' + i ] ); }
			for ( let i = 0; i < 2; i ++ ) { for ( const s of [ 'sedge', 'reed', 'lily' ] ) chainPut( s + i, c.cell[ s + i ] ); put( 'calamites' + i, c.cell[ 'calamites' + i ] ); put( 'knees' + i, c.cell[ 'knees' + i ] ); put( 'log' + i, c.cell[ 'log' + i ] ); }
			put( 'coconut0', c.cell.coconut0 );
		}
	}
	for ( const c of active ) c.jobs = [];
	if ( macro ) f._rebuildMacro( eyeV.x, eyeV.z ); else f._rebuildMicro( eyeV.x, eyeV.z );

	let bad = 0, spilled = 0, total = 0, tails = 0, dup = 0;
	for ( const k in L ) {
		const l = L[ k ];
		total += l.n;
		if ( l.n !== cnt[ k ] || l.w !== l.n ) { bad ++; console.log( '  count mismatch', k, l.n, cnt[ k ], l.w ); continue; }
		if ( sortRecs( l.data, l.n ).join( '|' ) !== want[ k ].slice().sort().join( '|' ) ) { bad ++; console.log( '  CONTENT differs', k ); }
		let at = 0; for ( let i = 0; i < l.spans.length; i += 3 ) { if ( l.spans[ i + 1 ] !== at ) { bad ++; console.log( '  span gap', k ); break; } at += l.spans[ i + 2 ]; }
		if ( at !== l.n ) { bad ++; console.log( '  spans do not tile', k, at, l.n ); }
		if ( l.lodOf ) { tails += l.tailN; if ( l.tailN !== l.lodOf.n ) { bad ++; console.log( '  tail size', k, l.tailN, l.lodOf.n ); } else if ( sortRecs( l.data.subarray( l.n * REC ), l.tailN ).join( '|' ) !== sortRecs( l.lodOf.data, l.lodOf.n ).join( '|' ) ) { bad ++; console.log( '  TAIL differs', k ); }
			let t = l.n; for ( let i = 0; i < l.tailSpans.length; i += 3 ) { if ( l.tailSpans[ i + 1 ] !== t ) { bad ++; console.log( '  tail span gap', k ); break; } t += l.tailSpans[ i + 2 ]; } }
		if ( l.geometry.instanceCount !== l.n || l.mesh.visible !== ( l.n + l.tailN > 0 ) ) { bad ++; console.log( '  upload state', k ); }
		if ( l.n + l.tailN > 0 && ( l.buffer.updateRanges.length !== 1 || l.buffer.updateRanges[ 0 ].count !== ( l.n + l.tailN ) * REC ) ) { bad ++; console.log( '  update range', k ); }
		if ( /Far|Imp/.test( k ) && l.n === l.capacity ) spilled ++;
		// the bands the shader is told match the level
		const p = l.mesh.drawParams, lod = l.lod;
		if ( lod ) {
			const exp = lod.level === 0 ? [ 0, - 2, - 1, b.nA, b.nB ] : lod.level === 1 ? [ 1, b.nA, b.nB, lod.hasImp ? b.mA : 1e9, lod.hasImp ? b.mB : 1e9 + 1 ] : [ 2, b.mA, b.mB, 1e9, 1e9 + 1 ];
			if ( exp.some( ( v, i ) => v !== p[ i ] ) ) { bad ++; console.log( '  draw params', k, p, exp ); }
		}
	}
	// every instance of a chain shows at some level: in a band in two, elsewhere in exactly one
	for ( const ch of f.chains ) {
		const keys = [ ch.near, ch.mid, ch.imp ].filter( Boolean ).map( ( l ) => Object.keys( L ).find( ( k ) => L[ k ] === l ) );
		const seen = new Map();
		for ( const k of keys ) for ( const r of want[ k ] ) seen.set( r, ( seen.get( r ) || 0 ) + 1 );
		for ( const [ , n ] of seen ) if ( n > 2 ) dup ++;
	}
	if ( dup ) { bad ++; console.log( '  instances in three levels at once', dup ); }
	// ---- per-pass runs with a real camera: nothing whose root is in view may be left out
	let missed = 0, drawn = 0, inView = 0;
	for ( let step = 0; step < 24; step ++ ) {
		const cam = new PerspectiveCamera( 60, step % 2 ? 0.46 : 1.78, 0.1, 5000 );
		cam.position.set( eyeV.x - f.data.offsetX, 3, eyeV.z - f.data.offsetZ );
		cam.rotation.set( step % 3 === 0 ? -0.5 : -0.05, step / 24 * Math.PI * 2, 0, 'YXZ' );
		cam.updateMatrixWorld( true ); cam.updateProjectionMatrix(); cam.matrixWorldInverse.copy( cam.matrixWorld ).invert();
		const vp = new Matrix4().multiplyMatrices( cam.projectionMatrix, cam.matrixWorldInverse );
		for ( const k in L ) {
			const l = L[ k ]; const runs = f._runs( l, cam ); const on = new Uint8Array( l.n );
			for ( let r = 0; r < runs.length; r += 2 ) { if ( runs[ r ] + runs[ r + 1 ] > l.n ) { missed ++; console.log( '  run past the layer', k ); } for ( let i = runs[ r ]; i < runs[ r ] + runs[ r + 1 ]; i ++ ) on[ i ] = 1; }
			for ( let i = 0; i < l.n; i ++ ) { if ( on[ i ] ) drawn ++; const v = new Vector4( l.data[ i * REC ], l.data[ i * REC + 1 ], l.data[ i * REC + 2 ], 1 ).applyMatrix4( vp ); if ( v.w > 0 && Math.abs( v.x ) <= v.w && Math.abs( v.y ) <= v.w && v.z >= 0 && v.z <= v.w ) { inView ++; if ( ! on[ i ] ) missed ++; } }
		}
	}
	// shadow cameras: near layers with a twin hand the last cascade to it; there the twin draws its own instances and the tail
	const sh = ( i ) => ( { isShadowCamera: true, cascadeIndex: i, cascadeCount: 3, projectionMatrix: new Matrix4(), matrixWorldInverse: new Matrix4() } ); // identity: a box round the origin
	let lodOK = true;
	for ( const k in L ) { const l = L[ k ]; const r0 = f._runs( l, sh( 0 ) ), r2 = f._runs( l, sh( 2 ) ); if ( l.lodOf && r0.length ) lodOK = false; if ( l.twin && r2.length ) lodOK = false; if ( l.lodOf ) for ( let r = 0; r < r2.length; r += 2 ) if ( r2[ r ] + r2[ r + 1 ] > l.n + l.tailN ) lodOK = false; }
	console.log( kind.padEnd( 6 ), 'layers', Object.keys( L ).length, '| instances', total, '| mid / card layers filled to capacity', spilled, '| shadow-tail instances', tails, '| drawn', ( 100 * drawn / ( total * 24 ) ).toFixed( 1 ) + '%', '| in view', ( 100 * inView / ( total * 24 ) ).toFixed( 1 ) + '%', '| MISSED', missed, '| cascade LOD routing', lodOK ? 'ok' : 'WRONG', '|', bad ? 'FAILURES ' + bad : 'identical to the rule' );
}
run( 'macro' ); run( 'micro' );
