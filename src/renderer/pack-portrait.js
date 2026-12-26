// 角色包只能加载主进程生成的内部资源地址，绝不将清单字符串当作代码。
async function decodeLayer(name) {
  const image = new Image();
  image.src = 'dragon://app/' + name;
  await image.decode();
  return image;
}

// 静态角色直接复用图片。需要分层时，预览和桌宠使用相同的原图像素坐标。
export async function packPortrait({ portrait, layers }) {
  const idle = await decodeLayer(portrait.idle);
  if (!layers.length && !portrait.gaze && !portrait.blink && !portrait.happy && !portrait.sad &&
      !portrait.motions?.length) return idle;
  const canvas = document.createElement('canvas');
  canvas.width = idle.naturalWidth;
  canvas.height = idle.naturalHeight;
  const ctx = canvas.getContext('2d');
  const pupils = portrait.gaze && await decodeLayer(portrait.gaze.pupils);
  const parts = await Promise.all(layers.map(decodeLayer));
  let frame = idle, x = 0, y = 0, generation = 0;
  // 每次绘制从底图重新合成，表情整图覆盖眼区，始终保留当前穿搭。
  function paint() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frame, 0, 0);
    if (pupils && frame === idle) ctx.drawImage(pupils, x, y);
    for (const part of parts) ctx.drawImage(part, 0, 0);
  }
  paint();
  // 解码只保留当前帧，避免长动作一次性展开全部图片。
  canvas.changePose = async file => {
    const ticket = ++generation;
    const next = file ? await decodeLayer(file).catch(() => idle) : idle;
    if (ticket !== generation) return;
    frame = next;
    paint();
  };
  // 瞳孔层按作者标定的最大偏移移动，静止时不重复重绘。
  canvas.look = point => {
    if (!pupils) return;
    const dx = Math.round(Math.tanh((point.x - 0.5) * 1.5) * portrait.gaze.x);
    const dy = Math.round(Math.tanh((point.y - 0.5) * 1.5) * portrait.gaze.y);
    if (dx === x && dy === y) return;
    x = dx;
    y = dy;
    if (frame === idle) paint();
  };
  return canvas;
}

// 每个桌宠窗口只保留一个角色动作控制器，换图、拖动和隐藏使旧计时器失效。
export class PackMotion {
  // 配置变化只重新安排受影响的动作，普通位置更新不重置眨眼间隔。
  configure(canvas, model, pressed) {
    const settings = model.appearance?.settings;
    const role = model.appearance?.pack;
    const visible = !!role && model.visible !== false && !document.hidden && !pressed;
    const blink = visible && settings?.blinkEnabled !== false && role.portrait.blink;
    const motion = visible && settings?.motion !== false;
    const enabled = visible && settings?.expressionsEnabled !== false;
    if (canvas === this.canvas && blink === this.blink && enabled === this.enabled && motion === this.motion) return;
    this.reset();
    this.canvas = canvas;
    this.portrait = role?.portrait;
    this.blink = blink;
    this.enabled = enabled;
    this.motion = motion;
    this.scheduleBlink();
  }

  // 静态角色不启动动作定时器。
  scheduleBlink() {
    if (!this.blink) return;
    this.timer = setTimeout(() => this.run([{ image: this.blink, ms: 145 }]), 2900 + Math.random() * 3700);
  }

  // 手动动作和任务表情共享互斥的时间线。
  play(name) {
    if (!this.enabled) return;
    if (name === 'happy' || name === 'sad') {
      const picture = this.portrait[name];
      if (picture) this.run([{ image: picture, ms: name === 'happy' ? 2000 : 4500 }]);
    } else if (this.motion) {
      const action = this.portrait.motions?.find(item => 'pack.' + item.id === name);
      if (action) this.run(action.frames);
    }
  }

  // 每帧解码完成后再计时，旧回调不能切换新角色。
  async run(frames) {
    this.reset();
    const ticket = this.ticket;
    for (const frame of frames) {
      await this.canvas.changePose(frame.image);
      if (ticket !== this.ticket) return;
      await new Promise(resolve => {
        this.wake = resolve;
        this.timer = setTimeout(resolve, frame.ms);
      });
      if (ticket !== this.ticket) return;
    }
    this.canvas.changePose();
    this.scheduleBlink();
  }

  // 动作被打断时释放等待中的计时器和对旧图片的引用。
  reset() {
    this.ticket = Symbol();
    clearTimeout(this.timer);
    this.wake?.();
    this.wake = null;
    this.canvas?.changePose?.();
  }
}
