import { FEMME, FEMME_KEYS, femmePreferences } from '../../shared/femme-actions.js';

// 动作页与其它偏好共享表单。换装即时生效，两套尚未保存的开关在编辑会话内分别保留。
export class ActionDrafts {
  // 只读写装扮相关的控件。日常的各场景动作选择始终留在原来的下拉框里。
  constructor(form) {
    this.fields = form.elements;
    this.reset();
  }

  // 保存、取消、导入或恢复默认值后，以新填入的普通设置为起点。
  reset() {
    this.wearing = false;
    this.daily = this.special = this.preset = null;
  }

  // 等待没有普通版独立开关，普通版以「只提醒」和「手持信封」区分。
  read() {
    const values = {};
    for (const key of FEMME_KEYS) {
      const field = this.fields.namedItem(key);
      if (field) values[key] = field.type === 'checkbox' ? field.checked : Number(field.value);
    }
    return values;
  }

  // 只在穿脱时更换控件值。切换语言、预览或开关总开关都不得清空未保存的修改。
  switchTo(wearing, settings) {
    if (this.wearing === wearing) return;
    const preset = this.fields.actionPreset;
    if (wearing) {
      this.daily = this.read();
      this.preset = preset.value;
      this.special ??= femmePreferences(settings, settings.femmeActions);
    } else {
      this.special = this.read();
    }
    this.wearing = wearing;
    preset.value = wearing ? FEMME : this.preset;
    for (const [key, value] of Object.entries(wearing ? this.special : this.daily)) {
      const field = this.fields.namedItem(key);
      if (!field) continue;
      if (field.type === 'checkbox') field.checked = value;
      else field.value = value;
    }
  }

  // 表单也会读取禁用项。保存前显式还原普通字段，避免把专属预设写进自定义组合。
  store(draft) {
    if (this.wearing) {
      this.special = this.read();
      Object.assign(draft, this.daily, {actionPreset:this.preset});
    }
    if (this.special) draft.femmeActions = { ...this.special };
    delete draft.statusWaiting;
    return draft;
  }
}
