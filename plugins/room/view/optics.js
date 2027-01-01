import * as T from './vendor/three.module.min.js';
import { REAR, RISE } from './layout.js';
import { texture } from './materials.js';

// 用柔光窗、浅色天花和暖色木地板生成小型环境贴图，给黄铜、石材、漆面统一的反光。
export function studioLight(scene) {
  const sky = texture(512, 256, (c, w, h) => {
    const field = c.createLinearGradient(0, 0, 0, h);
    for (const [p, color] of [
      [0, '#dad9df'],
      [0.34, '#adbcca'],
      [0.506, '#7e818b'],
      [0.529, '#79614f'],
      [1, '#ac8f7d'],
    ])
      field.addColorStop(p, color);
    c.fillStyle = field;
    c.fillRect(0, 0, w, h);
    for (const x of [13, 47, 81, 115, 194, 217, 241, 378, 411, 444]) {
      c.fillStyle = x < 180 ? '#fff1d9' : x > 300 ? '#ddebff' : '#ffcb88';
      c.fillRect(x, 57, x > 300 || x < 180 ? 32 : 19, 81);
    }
    c.fillStyle = '#fff7f0';
    c.fillRect(0, 39, w, 6);
  });
  sky.mapping = T.EquirectangularReflectionMapping;
  scene.environment = sky;
  return sky;
}

// 镜头关于墙面反射，投影矩阵裁去墙体背面。反射范围只覆盖屏幕实际看见的浴室或健身房镜子。
function reflections(kit, renderer, world, type) {
  const target = new T.WebGLRenderTarget(1024, 704, { type });
  // 只把人物和活动机件重画到透明目标，利用静态反射的深度遮住镜中的前景。
  target.depthTexture = new T.DepthTexture(1024, 704, T.UnsignedIntType);
  const dynamic = new T.WebGLRenderTarget(1024, 704, { type });
  dynamic.depthTexture = new T.DepthTexture(1024, 704, T.UnsignedIntType);
  const virtual = new T.PerspectiveCamera(),
    basis = new T.Matrix4();
  const clip = new T.Plane(),
    clip4 = new T.Vector4(),
    corner = new T.Vector4();
  const gaze = new T.Vector3(),
    pt = new T.Vector3();
  // 服装店的镜子沿 X 轴，住宅、别墅与健身房的镜子沿 Z 轴。轮缘反射按实际法线取值。
  const facing = { value: new T.Vector3(0, 0, 1) };
  const uniforms = {
    facing,
    image: { value: target.texture },
    basis: { value: basis },
    reflectivity: { value: 0 },
  };
  const polished = new T.ShaderMaterial({
    uniforms,
    vertexShader: `
   uniform mat4 basis;
   varying vec4 reflected;
   varying vec3 dir;
   void main(){
    vec4 p=modelMatrix*vec4(position,1.);
    reflected=basis*p;
    dir=cameraPosition-p.xyz;
    gl_Position=projectionMatrix*viewMatrix*p;
   }`,
    fragmentShader: `
   varying vec4 reflected;
   varying vec3 dir;
   uniform sampler2D image;
   uniform vec3 facing;
   uniform float reflectivity;
   void main(){
     vec2 uv=.5+.5*reflected.xy/max(.001,reflected.w);
     float rim=pow(1.-abs(dot(normalize(dir),facing)),3.);
     vec3 reflection=texture2D(image,clamp(uv,.001,.999)).rgb;
     vec3 c=mix(vec3(.105,.159,.209),reflection*vec3(.84,.917,.943)+vec3(.031,.046,.056),reflectivity);
     gl_FragColor=vec4(mix(c,vec3(.72,.844,.875),.43*rim),1.);
     #include <colorspace_fragment>
   }`,
  });
  const mirrorLayer = new T.Scene();
  const overlay = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    polygonOffset: true,
    polygonOffsetUnits: -2,
    polygonOffsetFactor: -1,
    vertexShader: polished.vertexShader,
    uniforms: {
      facing,
      basis: { value: basis },
      surface: { value: target.depthTexture },
      foreground: { value: dynamic.depthTexture },
      motion: { value: dynamic.texture },
    },
    fragmentShader: `varying vec4 reflected;
    varying vec3 dir;
    uniform sampler2D motion,foreground,surface;
    uniform vec3 facing;
    void main(){
      vec2 uv=.5+.5*reflected.xy/max(.001,reflected.w);
      if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))discard;
      vec4 actor=texture2D(motion,uv);
      if(actor.a<.12||texture2D(foreground,uv).x>texture2D(surface,uv).x+.000003)discard;
      float rim=pow(1.-abs(dot(normalize(dir),facing)),3.);
      vec3 c=actor.rgb*vec3(.84,.917,.943)+vec3(.031,.046,.056);
      gl_FragColor=vec4(mix(c,vec3(.72,.844,.875),.43*rim),actor.a);
      #include <colorspace_fragment>
    }`,
  });
  const geometry = [new T.CircleGeometry(0.454, 56), new T.PlaneGeometry(1.208, 2.445)];
  for (let i = -1; i < 5; i++) {
    const face = new T.Mesh(geometry[i === -1 ? 0 : 1], overlay);
    if (i === -1) face.position.set(-0.891, 1.817, REAR + 0.113);
    else face.position.set(-4.625 + (i - 2) * 1.218, RISE + 1.546, REAR + 0.175);
    face.userData.level = i === -1 ? 1 : 2;
    mirrorLayer.add(face);
  }
  kit.mirror.dispose();
  kit.mirror = polished;
  // 场馆镜片只复用已合批的原网格。弱引用随两处场景缓存一同释放，不给新地点再建渲染目标。
  const visitorLayers = new WeakMap(),
    range = new T.Box3();
  let visiblePanel = null;
  // 根据当前场所的可见镜片计算反射范围，镜面副本跟随原位置。
  function panels(source) {
    let surfaces = visitorLayers.get(source);
    if (!surfaces) {
      surfaces = { view: new T.Scene(), items: [] };
      // 只复制镜面本身，不将整面墙重复加入反射层。
      source.traverse((object) => {
        if (!object.isMesh || object.material !== polished) return;
        const face = new T.Mesh(object.geometry, overlay);
        face.matrixAutoUpdate = false;
        surfaces.view.add(face);
        surfaces.items.push({ object, face });
      });
      visitorLayers.set(source, surfaces);
    }
    range.makeEmpty();
    for (const { object, face } of surfaces.items) {
      face.visible = true;
      for (let p = object; p; p = p.parent)
        if (!p.visible) {
          face.visible = false;
          break;
        }
      if (!face.visible) continue;
      object.updateWorldMatrix(true, false);
      face.matrix.copy(object.matrixWorld);
      face.matrixWorldNeedsUpdate = true;
      range.expandByObject(object);
    }
    return range.isEmpty() ? null : surfaces.view;
  }
  // 斜截面在虚拟镜头空间中切除镜子背后的墙体，保留朝室内的部分。
  function trim(z) {
    clip.set(facing.value, -z - 0.007);
    clip.applyMatrix4(virtual.matrixWorldInverse);
    clip4.set(clip.normal.x, clip.normal.y, clip.normal.z, clip.constant);
    corner.set(Math.sign(clip4.x), Math.sign(clip4.y), 1, 1).applyMatrix4(virtual.projectionMatrixInverse);
    clip4.multiplyScalar(2 / clip4.dot(corner));
    const m = virtual.projectionMatrix.elements;
    m[2] = clip4.x;
    m[6] = clip4.y;
    m[10] = clip4.z + 1;
    m[14] = clip4.w;
    virtual.projectionMatrixInverse.copy(virtual.projectionMatrix).invert();
  }
  // 镜面不在屏幕中或处于剖切状态时不需要第二次绘制。
  function draw(camera, floor, source = world, mirror = null) {
    uniforms.reflectivity.value = 0;
    if (floor !== 1 && floor !== 2) return;
    visiblePanel = mirror ? panels(source) : null;
    if (mirror && !visiblePanel) return;
    const side = mirror?.axis === 'x',
      axis = side ? 'x' : 'z';
    facing.value.set(side ? 1 : 0, 0, side ? 0 : 1);
    const z = mirror ? range.min[axis] : REAR + (floor === 1 ? 0.111 : 0.1725);
    const y = (floor - 1) * RISE;
    if (camera.position[axis] <= z + 0.01 || camera.getWorldDirection(gaze).y < -0.983) return;
    // 镜头反射会左右换位。用反射相机投影四角，裁剪范围才和采样坐标相同。
    virtual.copy(camera);
    virtual.position[axis] = 2 * z - camera.position[axis];
    gaze[axis] = -gaze[axis];
    virtual.lookAt(gaze.add(virtual.position));
    virtual.projectionMatrix.elements[8] *= -1;
    virtual.projectionMatrixInverse.copy(virtual.projectionMatrix).invert();
    virtual.updateMatrixWorld();
    const horizontal = side ? 'z' : 'x';
    const [left, right, low, high] = mirror
      ? [range.min[horizontal], range.max[horizontal], range.min.y, range.max.y]
      : floor === 1
        ? [-1.37, -0.41, 1.31, 2.32]
        : [-7.71, -1.53, 0.26, 2.79];
    let x0 = 1,
      x1 = 0,
      y0 = 1,
      y1 = 0;
    for (const x of [left, right])
      for (const v of [low, high]) {
        pt.set(side ? z : x, y + v, side ? x : z).project(virtual);
        if (pt.z > 1) continue;
        x0 = Math.min(x0, 0.5 * pt.x + 0.5);
        x1 = Math.max(x1, 0.5 * pt.x + 0.5);
        y0 = Math.min(y0, 0.5 * pt.y + 0.5);
        y1 = Math.max(y1, 0.5 * pt.y + 0.5);
      }
    if (x0 >= x1 || y0 >= y1) return;
    basis.multiplyMatrices(virtual.projectionMatrix, virtual.matrixWorldInverse);
    trim(z);
    const w = target.width,
      h = target.height;
    target.scissor.set(
      Math.max(0, Math.floor(x0 * w) - 4),
      Math.max(0, Math.floor(y0 * h) - 4),
      Math.min(w, Math.ceil((x1 - x0) * w) + 8),
      Math.min(h, Math.ceil((y1 - y0) * h) + 8),
    );
    target.scissorTest = true;
    polished.visible = false;
    try {
      renderer.setRenderTarget(target);
      renderer.render(source, virtual);
    } finally {
      polished.visible = true;
      renderer.setRenderTarget(null);
    }
    uniforms.reflectivity.value = 1;
  }
  // 动态层无须为镜子重新提交住宅数千个批次。每帧只绘制可见镜片和同一套角色。
  function reflectPeople(objects, camera, floor) {
    if (!uniforms.reflectivity.value || !floor) return;
    for (const face of mirrorLayer.children) face.visible = face.userData.level === floor;
    dynamic.scissor.copy(target.scissor);
    dynamic.scissorTest = true;
    const alpha = renderer.getClearAlpha();
    try {
      renderer.setRenderTarget(dynamic);
      renderer.setClearAlpha(0);
      renderer.clear(true, true, false);
      renderer.render(objects, virtual);
    } finally {
      renderer.setClearAlpha(alpha);
      renderer.setRenderTarget(null);
    }
    renderer.render(visiblePanel ?? mirrorLayer, camera);
  }
  // 离开视图同时释放静态反射、人物深度和镜片资源。
  function dispose() {
    target.dispose();
    dynamic.dispose();
    overlay.dispose();
    for (const geo of geometry) geo.dispose();
  }
  return { draw, reflectPeople, dispose };
}

// 从深度重建视空间位置，对邻近接触边界做短程遮蔽，柔和压缩过亮的灯光并保留木纹的暖色。
const finishPass = `
 varying vec2 uv0;
 uniform sampler2D picture;
 uniform sampler2D depthMap;
 uniform vec2 stepSize;
 uniform vec2 clipRange;
 uniform vec2 widthAtUnit;
 uniform vec2 lensShift;

 uniform float exposure;
 uniform float night;
 uniform float baseY;
 uniform float storeys;
 uniform vec4 focusBounds;
 uniform bool district;
 uniform mat4 toWorld;
 // 透视深度到世界米制距离。
 float depthAt(vec2 uv){
   float d=texture2D(depthMap,uv).x;
   return clipRange.x*clipRange.y/(clipRange.y-(clipRange.y-clipRange.x)*d);
 }
 vec3 viewPoint(vec2 uv){
   return vec3((uv*2.-1.+lensShift)*widthAtUnit,-1.)*depthAt(uv);
 }
 // 取跨越深度跃变较小的一侧，防止剪影边产生黑边。
 vec3 tangentAt(vec3 p,vec2 stepBy){
   vec3 a=p-viewPoint(uv0-stepBy),b=viewPoint(uv0+stepBy)-p;
   return abs(a.z)<abs(b.z)?a:b;
 }
 // 空间螺旋分布避免相同半径形成暗环，超出邻域或在模型背后的采样不参与遮蔽。
 float occlusion(vec3 p){
   vec3 dx=tangentAt(p,vec2(stepSize.x,0.));
   vec3 dy=tangentAt(p,vec2(0.,stepSize.y));
   vec3 normal=normalize(cross(dx,dy));
   float r=district?.164:.379;
   vec2 span=clamp(r/(-p.z*2.*widthAtUnit),stepSize*4.,stepSize*71.);
   float phase=6.2831853*fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
   vec2 dir=vec2(cos(phase),sin(phase));
   float total=0.;
   for(int i=0;i<18;i++){
     float f=(float(i)+.89)/18.;
     vec2 q=uv0+span*(.045+f*f*.955)*dir;
     vec3 delta=viewPoint(q)-p;
     float len=max(.001,length(delta));
     float contribution=max(0.,(dot(delta,normal)-.0035)/len-.062);
     total+=contribution*(1.-smoothstep(.051,r*1.41,len))*(1.-smoothstep(.418,.501,max(abs(q.x-.5),abs(q.y-.5))));
     dir=mat2(-.73737,.67549,-.67549,-.73737)*dir;
   }
   return 1.-min(.492,total*.116);
 }
 // 只在超过材质反射亮度的区域轻微扩散，玻璃窗不会形成一片白雾。
 vec3 glow(vec2 q){
   vec3 c=texture2D(picture,q).rgb;
   return max(c-vec3(.992,.869,.773),0.)/(1.+c);
 }
 void main(){
   vec3 p=viewPoint(uv0);
   vec3 at=(toWorld*vec4(p,1.)).xyz;
   vec3 c=texture2D(picture,uv0).rgb;
   #ifdef SOFTWARE_SMOOTH
     // 软件后端在最终合成时根据亮度边缘轻微平滑，保留纹理的低对比度细节。
     vec3 horizontal=texture2D(picture,uv0+vec2(stepSize.x,0.)).rgb+texture2D(picture,uv0-vec2(stepSize.x,0.)).rgb;
     vec3 vertical=texture2D(picture,uv0+vec2(0.,stepSize.y)).rgb+texture2D(picture,uv0-vec2(0.,stepSize.y)).rgb;
     vec3 neighbours=(horizontal+vertical)*.25;
     float contrast=abs(dot(c-neighbours,vec3(.2126,.7152,.0722)));
     c=mix(c,neighbours,.427*smoothstep(.033,.162,contrast));
   #endif
   float outside=max(abs(at.x-.65)-8.706,max(abs(at.z-1.)-6.937,baseY-.616-at.y));
   float entry=max(abs(at.x-10.63)-1.61,max(abs(at.z+1.766)-4.017,-.616-at.y));
   outside=min(outside,max(entry,baseY-.01));
   // 住宅的尺寸不应裁掉别墅的院子，也不应让城郊地标比中央街区模糊。
   if(focusBounds.y>focusBounds.x){
     outside=max(max(focusBounds.x-at.x,at.x-focusBounds.y),max(focusBounds.z-at.z,at.z-focusBounds.w));
   }
   float bg=smoothstep(.08,10.,outside);
   {
     // 室内的真实接触处增加遮蔽，远景仅模拟轻微离焦。
     if(outside<.22&&(!district||at.y>.017)&&at.y<baseY+storeys*3.36+1.47)c*=occlusion(p);
     if(bg>.04){
       vec2 s=stepSize*bg*1.132;
       vec3 avg=texture2D(picture,uv0+s).rgb+texture2D(picture,uv0-s).rgb+
         texture2D(picture,uv0+vec2(s.x,-s.y)).rgb+texture2D(picture,uv0+vec2(-s.x,s.y)).rgb;
       c=mix(c,avg*.25,bg*.528);
     }
     vec3 halo=vec3(0.);
     for(int i=0;i<10;i++){
       float t=float(i)*2.39996;
       halo+=glow(uv0+vec2(cos(t),sin(t))*stepSize*(2.+1.19*float(i)));
     }
     c+=halo*(.044+.057*night);
   }
   // 色阶只压缩肩部，深色保留可辨的纹理和接触边。
   c=max((c-.004)*exposure,0.);
   float maxc=max(c.r,max(c.g,c.b));
   if(maxc>.713){
     float reduced=.713+.287*(1.-exp(-3.484*(maxc-.713)));
     c*=reduced/maxc;
     c=mix(c,vec3(reduced),.089*(1.-exp(-maxc)));
   }
   float luma=dot(c,vec3(.2126,.7152,.0722));
   c=mix(vec3(luma),c,mix(1.065,.965,bg));
   vec2 xy=uv0-.5;
   c*=1.018-.361*dot(xy,xy);
   gl_FragColor=vec4(max(c,0.),1.);
   #include <colorspace_fragment>
 }
`;

// 桌面显卡使用带深度的 HDR 缓冲区，兼容模式保留同一套材质、轮廓和镜头交互。
export function optics(renderer, scene, kit) {
  const gl = renderer.getContext();
  const hdr = renderer.extensions.has('EXT_color_buffer_float');
  const type = hdr ? T.HalfFloatType : T.UnsignedByteType;
  const samples = gl.getInternalformatParameter(gl.RENDERBUFFER, hdr ? gl.RGBA16F : gl.RGBA8, gl.SAMPLES);
  // 纯软件光栅化无法高效完成多重采样解析。启动时选定一次，镜头运动时不改变材质、画布或曝光。
  const driver = gl.getExtension('WEBGL_debug_renderer_info');
  const software =
    driver && /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(driver.UNMASKED_RENDERER_WEBGL));
  const maxSamples = software ? 0 : Math.min(4, samples?.[0] ?? 0);
  const reflection = reflections(kit, renderer, scene, type);
  // 移动和停下始终使用同一张高质量纹理，曝光、抗锯齿、倒影、接触阴影和光晕都不随输入事件切换。
  const target = new T.WebGLRenderTarget(2, 2, {
    type,
    samples: maxSamples,
    depthTexture: new T.DepthTexture(2, 2, T.UnsignedIntType),
  });
  const parameters = {
    picture: { value: null },
    depthMap: { value: null },
    stepSize: { value: new T.Vector2() },
    clipRange: { value: new T.Vector2() },
    widthAtUnit: { value: new T.Vector2() },
    lensShift: { value: new T.Vector2() },

    exposure: { value: 1 },
    night: { value: 0 },
    toWorld: { value: new T.Matrix4() },
    baseY: { value: 0 },
    storeys: { value: 1 },
    focusBounds: { value: new T.Vector4(0, 0, 0, 0) },
    district: { value: false },
  };
  const finalScene = new T.Scene(),
    screen = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const material = new T.ShaderMaterial({
    uniforms: parameters,
    defines: software ? { SOFTWARE_SMOOTH: 1 } : {},
    depthTest: false,
    depthWrite: false,
    vertexShader: 'varying vec2 uv0;void main(){uv0=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: finishPass,
  });
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  finalScene.add(quad);
  // 街区和深度保留在显存，静止镜头只对整座城市做一次光照、接触阴影与抗锯齿。
  const backdrop = new T.WebGLRenderTarget(2, 2, { depthBuffer: false, colorSpace: T.SRGBColorSpace });
  const saved = new T.Scene();
  const composite = new T.ShaderMaterial({
    uniforms: { image: { value: backdrop.texture }, terrain: { value: target.depthTexture } },
    vertexShader: material.vertexShader,
    fragmentShader: `varying vec2 uv0;
      uniform sampler2D image;
      uniform sampler2D terrain;
      void main(){
        gl_FragDepth=texture2D(terrain,uv0).x;
        gl_FragColor=texture2D(image,uv0);
        #include <colorspace_fragment>
      }`,
    depthTest: true,
    depthFunc: T.AlwaysDepth,
    depthWrite: true,
  });
  const base = new T.Mesh(quad.geometry, composite);
  base.frustumCulled = false;
  saved.add(base);
  // 恢复建筑、桥拱和路面深度，再按正常深度测试绘制车船。
  let reflectedFloor = 0;
  // 视角静止时复用房间深度，只更新人物、机件和反射。
  function animate(camera, objects, image = backdrop.texture) {
    composite.uniforms.image.value = image;
    renderer.setRenderTarget(null);
    renderer.render(saved, screen);
    if (!objects) return;
    const clear = renderer.autoClear;
    try {
      renderer.autoClear = false;
      if (reflectedFloor) reflection.reflectPeople(objects, camera, reflectedFloor);
      renderer.render(objects, camera);
    } finally {
      renderer.autoClear = clear;
    }
  }
  // 画面尺寸设上限，避免超宽屏窗口的多重采样资源随分辨率无限增长。
  function resize(w, h) {
    target.setSize(w, h);
    backdrop.setSize(w, h);
  }
  // 只有正在操作或者画面改变时才会调用绘制。
  function render(camera, floor, time, world = scene, objects = null, editing = false) {
    // 网格下直接合成原画面和可动部件，沿用同一深度和采样率，跳过镜面与两次全屏处理之间的中转。
    if (editing) {
      reflectedFloor = 0;
      renderer.setRenderTarget(target);
      renderer.render(world, camera);
      animate(camera, objects, target.texture);
      return;
    }
    // 装修下扩画面使用偏轴投影，深度还原也按实际投影矩阵取视锥宽高。
    const projection = camera.projectionMatrix.elements;
    parameters.clipRange.value.set(camera.near, camera.far);
    parameters.widthAtUnit.value.set(1 / projection[0], 1 / projection[5]);
    parameters.lensShift.value.set(projection[8], projection[9]);
    parameters.stepSize.value.set(1 / target.width, 1 / target.height);

    parameters.toWorld.value.copy(camera.matrixWorld);
    parameters.night.value = Number(time === 'night');
    parameters.baseY.value = Math.max(0, floor - 1) * RISE;
    const area = world.userData.focusBounds;
    if (area) parameters.focusBounds.value.fromArray(area);
    else parameters.focusBounds.value.set(0, 0, 0, 0);
    parameters.district.value = !!world.userData.district;
    parameters.storeys.value = world === scene ? (floor ? 1 : 3) : world.userData.district ? 3 : 2;
    parameters.exposure.value = time === 'day' ? 1.035 : time === 'night' ? 1.175 : 1.074;
    reflectedFloor = world === scene ? floor : world.userData.mirrorArea ? 1 : 0;
    // 新场馆复用同一张镜面渲染目标，按实际镜墙范围裁剪，切换场景只更新矩阵。
    if (world === scene) reflection.draw(camera, floor);
    else if (world.userData.mirrorArea) reflection.draw(camera, 1, world, world.userData.mirrorArea);
    renderer.setRenderTarget(target);
    renderer.render(world, camera);
    renderer.setRenderTarget(objects ? backdrop : null);
    parameters.picture.value = target.texture;
    parameters.depthMap.value = target.depthTexture;
    renderer.render(finalScene, screen);
    if (objects) animate(camera, objects);
  }
  // 关闭页面时同步释放所有离屏缓冲及后处理资源。
  function dispose() {
    reflection.dispose();
    backdrop.dispose();
    composite.dispose();
    target.dispose();
    material.dispose();
    quad.geometry.dispose();
  }
  return { render, animate, resize, dispose };
}
