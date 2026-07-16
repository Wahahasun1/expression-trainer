// 设置页逻辑

const PROVIDER_CONFIG = {
  openai: {
    needsKey: true,
    keyHint: '在 platform.openai.com 获取',
    models: [
      { value: 'gpt-4o-mini', label: 'GPT-4o Mini（推荐）' },
      { value: 'gpt-4o', label: 'GPT-4o' },
      { value: 'gpt-3.5-turbo', label: 'GPT-3.5 Turbo' }
    ]
  },
  deepseek: {
    needsKey: true,
    keyHint: '在 platform.deepseek.com 获取',
    models: [
      { value: 'deepseek-chat', label: 'DeepSeek Chat（推荐）' },
      { value: 'deepseek-coder', label: 'DeepSeek Coder' }
    ]
  },
  ollama: {
    needsKey: false,
    models: [
      { value: 'qwen2.5:7b', label: 'Qwen 2.5 7B（推荐）' },
      { value: 'llama3.1:8b', label: 'Llama 3.1 8B' },
      { value: 'mistral:7b', label: 'Mistral 7B' }
    ]
  },
  custom: {
    needsKey: true,
    keyHint: '自定义 API Key',
    models: []
  }
};

/** 判断预设名是否在 Ollama 已装列表中（兼容 :latest 等标签） */
function isOllamaModelInstalled(preset, installedNames) {
  if (!preset || !installedNames?.length) return false;
  const set = new Set(installedNames);
  if (set.has(preset)) return true;
  // qwen2.5:7b ↔ qwen2.5:7b:latest 少见，但兼容 name 恰好等于 preset
  return installedNames.some((name) => {
    if (name === preset) return true;
    // mistral:7b 匹配 mistral:7b-instruct 等：要求前缀一致且同主版本族
    if (name.startsWith(preset + '-') || name.startsWith(preset + '_')) return true;
    const [pModel, pTag] = preset.split(':');
    const [nModel, nTag] = name.split(':');
    if (pModel !== nModel) return false;
    if (!pTag) return true;
    return nTag === pTag || nTag === `${pTag}-latest`;
  });
}

class SettingsPage {
  constructor() {
    this.providerSelect = document.getElementById('provider');
    this.apikeyInput = document.getElementById('apikey');
    this.apikeyHint = document.getElementById('apikey-hint');
    this.modelSelect = document.getElementById('model');
    this.modelHint = document.getElementById('model-hint');
    this.ollamaUrlInput = document.getElementById('ollama-url');
    this.customEndpointInput = document.getElementById('custom-endpoint');
    this.customModelInput = document.getElementById('custom-model');
    this.btnSave = document.getElementById('btn-save');
    this.saveSuccess = document.getElementById('save-success');

    this.groupApikey = document.getElementById('group-apikey');
    this.groupOllama = document.getElementById('group-ollama');
    this.groupCustom = document.getElementById('group-custom');
    this.groupCustomModel = document.getElementById('group-custom-model');

    this.ollamaInstalled = [];
    this.ollamaDetectError = '';
    this.pendingModel = null;

    this.bindEvents();
    this.loadSettings();
  }

  bindEvents() {
    this.providerSelect.addEventListener('change', () => this.onProviderChange());
    this.btnSave.addEventListener('click', () => this.save());
    // 改 Ollama 地址后重新检测已装模型
    this.ollamaUrlInput.addEventListener('change', () => {
      if (this.providerSelect.value === 'ollama') this.onProviderChange();
    });
  }

  async loadSettings() {
    const settings = await window.api.getSettings();

    this.providerSelect.value = settings.provider || 'deepseek';
    this.apikeyInput.value = settings.apiKey || '';
    this.ollamaUrlInput.value = settings.ollamaUrl || 'http://localhost:11434';
    this.customEndpointInput.value = settings.customEndpoint || '';
    this.customModelInput.value = settings.customModel || '';
    this.pendingModel = settings.model || null;

    await this.onProviderChange();
  }

  async onProviderChange() {
    const provider = this.providerSelect.value;
    const config = PROVIDER_CONFIG[provider];

    this.groupApikey.classList.toggle('visible', config.needsKey);
    this.groupOllama.classList.toggle('visible', provider === 'ollama');
    this.groupCustom.classList.toggle('visible', provider === 'custom');
    this.groupCustomModel.classList.toggle('visible', provider === 'custom');

    if (config.keyHint) {
      this.apikeyHint.textContent = config.keyHint;
    }

    if (provider === 'ollama') {
      await this.refreshOllamaInstalled();
    }

    this.fillModelOptions(provider, config);
  }

  async refreshOllamaInstalled() {
    const url = this.ollamaUrlInput.value.trim() || 'http://localhost:11434';
    this.modelHint.textContent = '正在检测本机已安装模型…';
    const result = await window.api.listOllamaModels(url);
    if (result.success) {
      this.ollamaInstalled = result.models || [];
      this.ollamaDetectError = '';
    } else {
      this.ollamaInstalled = [];
      this.ollamaDetectError = result.error || '无法连接 Ollama';
    }
  }

  fillModelOptions(provider, config) {
    this.modelSelect.innerHTML = '';
    if (!config.models.length) {
      this.modelSelect.parentElement.style.display = 'none';
      this.modelHint.textContent = '';
      return;
    }

    this.modelSelect.parentElement.style.display = '';
    let firstInstalledValue = null;

    config.models.forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.value;

      if (provider === 'ollama') {
        const installed = isOllamaModelInstalled(m.value, this.ollamaInstalled);
        opt.textContent = installed
          ? `${m.label} · 已安装`
          : `${m.label} · 未安装`;
        opt.disabled = !installed;
        if (installed && !firstInstalledValue) firstInstalledValue = m.value;
      } else {
        opt.textContent = m.label;
      }

      this.modelSelect.appendChild(opt);
    });

    // 恢复用户已选模型；若选的是未安装项，则改落到第一个已安装
    const want = this.pendingModel;
    if (provider === 'ollama') {
      if (want && isOllamaModelInstalled(want, this.ollamaInstalled)) {
        this.modelSelect.value = want;
      } else if (firstInstalledValue) {
        this.modelSelect.value = firstInstalledValue;
      } else {
        // 全部未安装：允许显示第一项但保存时拦截
        this.modelSelect.selectedIndex = 0;
      }

      if (this.ollamaDetectError) {
        this.modelHint.textContent = `检测失败：${this.ollamaDetectError}（请确认 ollama serve 已启动）`;
      } else {
        const n = this.ollamaInstalled.length;
        this.modelHint.textContent = n
          ? `本机检测到 ${n} 个模型；灰色「未安装」不可选`
          : '本机未检测到任何模型，请先 ollama pull';
      }
    } else {
      if (want) this.modelSelect.value = want;
      this.modelHint.textContent = '';
    }

    this.pendingModel = this.modelSelect.value;
  }

  async save() {
    const provider = this.providerSelect.value;
    const model = this.modelSelect.value;

    if (provider === 'ollama') {
      if (!model || this.modelSelect.selectedOptions[0]?.disabled) {
        this.modelHint.textContent = '请选择已安装的模型，未安装项不可保存';
        this.modelHint.style.color = '#ff6b6b';
        return;
      }
      this.modelHint.style.color = '';
    }

    const settings = {
      provider,
      apiKey: this.apikeyInput.value.trim(),
      model,
      ollamaUrl: this.ollamaUrlInput.value.trim(),
      customEndpoint: this.customEndpointInput.value.trim(),
      customModel: this.customModelInput.value.trim()
    };

    await window.api.saveSettings(settings);

    this.saveSuccess.classList.add('show');
    setTimeout(() => {
      window.close();
    }, 800);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  new SettingsPage();
});
