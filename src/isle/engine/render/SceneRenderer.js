import { GPU } from '../gpu/GPU.js';
import { RenderTarget } from '../gpu/Texture.js';
import { Material } from './Material.js';
import { FullscreenPass } from './FullscreenPass.js';
import { Mesh } from '../scene/Mesh.js';
import { Scene } from '../scene/Scene.js';
import { Frustum, Matrix4, Sphere, Vector3 } from '../math/index.js';

const _local = new Vector3();
const _sphere = new Sphere();
const _frustum = new Frustum();
const _vp = new Matrix4();
const _inv = new Matrix4();

export const LAYERS = {
	OPAQUE: 0,
	WATER: 1,
	TRANSPARENT: 2,
	REFLECT_ONLY: 3,
};

// The scene's colour targets: colour only. The motion vectors (rgba16float) and the water mask (rgba8unorm) this
// renderer used to write beside it are read by nothing in this build — there is no temporal resolve, and the
// present pass takes colour and depth — yet every pixel of every pass paid for them: 12 of its 20 bytes, blended
// in the water pass, and every vertex two more clip positions. To have them back, list all three again:
// [ 'rgba16float', 'rgba16float', 'rgba8unorm' ] (the mesh shader, the pipelines and the sky follow the count).
export const SCENE_FORMATS = [ 'rgba16float' ];
const SCENE_NAMES = [ 'color', 'velocity', 'waterMask' ];
export const DEPTH_FORMAT = 'depth32float';

// Scene renderer (internal resolution = output * scale, upscaled later by TAAU):
//   1. opaque layer -> sceneRT (HDR color + velocity + water mask, reversed-Z float depth), then the
//      background (sky) where nothing was drawn
//   2. copies of color / depth -> opaqueCopy (sampled by the water for refraction / absorption), and a
//      half float copy of the depth (opaqueDepthHalf)
//   3. hull masks (closed volumes the sea is not drawn inside)
//   4. water + transparent layers -> sceneRT on top. Velocity blends premultiplied there: opaque
//      outputs overwrite it, blended effects write ( v * a, 0, a ), glass writes 0.
// sceneRT textures: [ 0 ] color, [ 1 ] velocity (uv-space motion cur - prev in xy), [ 2 ] water mask
// (r = the visible surface is seen from below, g = a water surface is the visible surface).
export class SceneRenderer {

	constructor( meshRenderer, scene, camera ) {

		this.meshRenderer = meshRenderer;
		this.scene = scene;
		this.camera = camera;
		this.scale = 1;
		this.width = 1;
		this.height = 1;
		this.sceneRT = new RenderTarget( 1, 1, { colors: SCENE_FORMATS.map( ( format, i ) => ( { format, name: SCENE_NAMES[ i ] } ) ), depth: DEPTH_FORMAT, label: 'scene' } );
		// (null unless SCENE_FORMATS lists them)
		this.velocityTexture = this.sceneRT.textures[ 1 ] || null;
		this.waterMaskTexture = this.sceneRT.textures[ 2 ] || null;
		this.opaqueCopy = new RenderTarget( 1, 1, { colors: [ 'rgba16float' ], depth: DEPTH_FORMAT, label: 'opaqueCopy' } );
		// (perf, isle13 follow-up) the copy lives at HALF the internal resolution and is filled by
		// the two downsample passes below instead of 1:1 texture copies: a quarter of the copy
		// bandwidth and a quarter of the memory the water samples. Everything that reads the copy
		// works in uv or in textureDimensions() units (the water's bent refraction / absorption
		// reads, the spray depth), so the picture is unchanged — the water sees the seabed through
		// a distorted ray, far below one copy texel of difference. One reader needed care: the SSR
		// cull tiles (ocean/SSRCull.js) are counted in screen pixels, so their kernel converts
		// between the copy's texels and the screen (see there) — without that, every tile past the
		// copy's own width read as empty sky and the reflection march was culled on half the water.
		this.copyScale = 0.5;
		this._copyColorPass = new FullscreenPass( {
			label: 'opaque copy colour (half res)',
			bindings: { copySrcColor: { texture: () => this.sceneRT.texture } },
			code: /* wgsl */`fn fragment( in: FSIn ) -> vec4f { return textureSampleLevel( copySrcColor, smpLinearClamp, in.uv, 0.0 ); }`,
			colorFormats: [ 'rgba16float' ],
		} );
		this._copyDepthPass = new FullscreenPass( {
			label: 'opaque copy depth (half res)',
			bindings: { copySrcDepth: { texture: () => this.sceneRT.depthTexture, sampleType: 'unfilterable-float' } },
			// reversed-Z: the largest of the 2x2 block is the nearest opaque surface — the
			// conservative pick for the water's "is something behind the surface" tests
			code: /* wgsl */`
@fragment fn fs( in: FSIn ) -> @builtin( frag_depth ) f32 {
	let size = vec2i( textureDimensions( copySrcDepth ) );
	let base = vec2i( in.pos.xy ) * 2;
	var d = 0.0;
	for ( var y = 0; y < 2; y ++ ) {
		for ( var x = 0; x < 2; x ++ ) {
			d = max( d, textureLoad( copySrcDepth, min( base + vec2i( x, y ), size - 1 ), 0 ).x );
		}
	}
	return d;
}
`,
			colorFormats: [],
			depthFormat: DEPTH_FORMAT,
			depthWrite: true,
		} );
		// (The half-float copy of the opaque depth made here every frame, with a full-screen pass of its own, is gone.
		// It only fed the water's reflection march: that reads the depth copy above now, and does not run at all for
		// the rays that can hit nothing — see ocean/SSRCull.js, built in onBeforeWater.)
		this.hullMaskRT = new RenderTarget( 1, 1, { colors: [ 'r16float' ], depth: DEPTH_FORMAT, label: 'hullMask' } );
		this.hullMaskScene = new Scene();
		this.hullMaskMaterial = new Material( { name: 'hullMask', lit: false, side: 'double', surface: 's.albedo = vec3f( length( in.P - frame.cameraPos ), 0.0, 0.0 ); s.emissive = vec3f( 0.0 );' } );
		this.hullMasks = [];
		this.hullMaskActive = { value: 0 };
		// background: an object with draw( renderPassEncoder ) using SCENE_FORMATS + DEPTH_FORMAT,
		// depth compare 'equal' at depth 0 (see Sky)
		this.background = null;
		this.clearColor = [ 0, 0, 0, 1 ];
		this.onBeforeWater = null;

	}

	setSize( w, h ) {

		this.width = w;
		this.height = h;
		this.sceneRT.setSize( w, h );
		this.opaqueCopy.setSize( Math.max( 1, Math.round( w * this.copyScale ) ), Math.max( 1, Math.round( h * this.copyScale ) ) );

		this.hullMaskRT.setSize( w, h );

	}

	// register a closed volume that follows `object`
	addHullMask( geometry, object ) {

		geometry.computeBoundingBox();
		geometry.computeBoundingSphere();
		const mesh = new Mesh( geometry, this.hullMaskMaterial );
		mesh.matrixAutoUpdate = false;
		mesh.frustumCulled = false;
		this.hullMaskScene.add( mesh );
		this.hullMasks.push( { mesh, object, box: geometry.boundingBox.clone().expandByScalar( 0.05 ), sphere: geometry.boundingSphere } );
		return mesh;

	}

	_renderHullMasks( camera ) {

		let active = 0;
		_frustum.setFromProjectionMatrix( _vp.multiplyMatrices( camera.projectionMatrix, camera.matrixWorldInverse ) );
		for ( const h of this.hullMasks ) {

			h.object.updateWorldMatrix( true, false );
			h.mesh.matrix.copy( h.object.matrixWorld );
			h.mesh.matrixWorld.copy( h.object.matrixWorld );
			_local.setFromMatrixPosition( camera.matrixWorld ).applyMatrix4( _inv.copy( h.object.matrixWorld ).invert() );
			const on = ! h.box.containsPoint( _local ) && _frustum.intersectsSphere( _sphere.copy( h.sphere ).applyMatrix4( h.object.matrixWorld ) );
			h.mesh.visible = on;
			if ( on ) active ++;

		}

		this.hullMaskActive.value = active > 0 ? 1 : 0;
		if ( ! active ) return;
		const rt = this.hullMaskRT;
		this.meshRenderer.render( this.hullMaskScene, {
			label: 'hull mask', kind: 'color', camera, colorViews: [ rt.texture.view() ], colorFormats: rt.formats,
			clearColors: [ [ 0, 0, 0, 0 ] ], depthView: rt.depthTexture.view(), depthFormat: DEPTH_FORMAT, clearDepth: 0, cull: false,
		} );

	}

	render() {

		const { scene, camera, meshRenderer: mr } = this;
		const rt = this.sceneRT;
		const views = rt.textures.map( ( t ) => t.view() );
		const common = { camera, colorViews: views, colorFormats: rt.formats, depthView: rt.depthTexture.view(), depthFormat: DEPTH_FORMAT, kind: 'main' };

		// 1. opaques + background
		mr.render( scene, {
			...common, label: 'opaque', layerMask: 1 << LAYERS.OPAQUE,
			clearColors: [ this.clearColor, [ 0, 0, 0, 0 ], [ 0, 0, 0, 0 ] ].slice( 0, views.length ), clearDepth: 0,
			after: this.background ? ( rp ) => this.background.draw( rp ) : null,
		} );

		// 2. copies for refraction — downsampled to the copy's half resolution (see the
		// constructor): a bilinear colour blit and a 2x2-max depth blit, replacing the old
		// full-size 1:1 texture copies
		this._copyColorPass.render( { colorViews: [ this.opaqueCopy.texture ], clear: [ 0, 0, 0, 0 ] } );
		const enc = GPU.getEncoder();
		const drp = enc.beginRenderPass( {
			label: 'opaque copy depth (half res)',
			colorAttachments: [],
			depthStencilAttachment: { view: this.opaqueCopy.depthTexture.view(), depthLoadOp: 'clear', depthClearValue: 0, depthStoreOp: 'store' },
		} );
		this._copyDepthPass.draw( drp );
		drp.end();


		// 3. hull interiors
		if ( this.hullMasks.length > 0 ) this._renderHullMasks( camera );
		if ( this.onBeforeWater ) this.onBeforeWater();

		// 4. water + transparents
		mr.render( scene, { ...common, label: 'water + transparent', late: true, layerMask: ( 1 << LAYERS.WATER ) | ( 1 << LAYERS.TRANSPARENT ) } );

	}

}
