/**
 * AI反馈模块 - 支持多后端
 * 支持 DeepSeek / OpenAI / Ollama / 自定义 OpenAI 兼容接口
 */

const { getRealtimePrompt, getSessionSummaryPrompt, getReportPrompt } = require('./prompts');

// 各后端的 API 配置
const PROVIDER_ENDPOINTS = {
  openai: 'https://api.openai.com/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/v1/chat/completions'
};

/**
 * 发送请求到 OpenAI 兼容接口
 */
async function callAPI(endpoint, apiKey, model, messages, maxTokens = 200) {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: maxTokens,
      temperature: 0.7
    })
  });

  if (!response.ok) {
    const error = await response.text();
    throw new Error(`API 请求失败 (${response.status}): ${error}`);
  }

  const data = await response.json();
  return data.choices[0].message.content;
}

/**
 * 获取endpoint和配置
 */
function getProviderConfig(settings) {
  const { provider, apiKey, model, ollamaUrl, customEndpoint, customModel } = settings;

  switch (provider) {
    case 'deepseek':
      return {
        endpoint: PROVIDER_ENDPOINTS.deepseek,
        apiKey,
        model: model || 'deepseek-chat'
      };
    case 'openai':
      return {
        endpoint: PROVIDER_ENDPOINTS.openai,
        apiKey,
        model: model || 'gpt-4o-mini'
      };
    case 'deepseek':
      return {
        endpoint: PROVIDER_ENDPOINTS.deepseek,
        apiKey,
        model: model || 'deepseek-chat'
      };
    case 'ollama':
      return {
        endpoint: `${ollamaUrl || 'http://localhost:11434'}/v1/chat/completions`,
        apiKey: 'ollama', // Ollama 不需要真实key但接口需要这个字段
        model: model || 'qwen2.5:7b'
      };
    case 'custom':
      return {
        endpoint: customEndpoint,
        apiKey,
        model: customModel || model
      };
    default:
      throw new Error(`未知的 provider: ${provider}`);
  }
}

/**
 * 按字段解析（支持多行，直到下一个大写 KEY）
 */
function pickField(text, key) {
  const re = new RegExp(
    `${key}\\s*[:：]\\s*([\\s\\S]*?)(?=\\n\\s*(?:TYPE|QUOTE|WHY|FIX|DRILL|FRAME|STRUCT|REORG|HABIT|CAUSE|IMPROVE)\\s*[:：]|$)`,
    'i'
  );
  const m = String(text).match(re);
  return m ? m[1].trim() : '';
}

/**
 * 解析教练卡片文本为结构化对象
 */
function parseFeedbackCard(raw) {
  if (!raw || !String(raw).trim()) return null;
  const text = String(raw).trim();
  const type = pickField(text, 'TYPE');
  const quote = pickField(text, 'QUOTE');
  const why = pickField(text, 'WHY');
  const fix = pickField(text, 'FIX');
  const drill = pickField(text, 'DRILL');
  if (type || quote || why || fix || drill) {
    return { type: type || '结构', quote, why, fix, drill, raw: text };
  }
  return { type: '提醒', quote: '', why: text, fix: '', drill: '', raw: text };
}

/**
 * 解析结束总结卡（考察点 + 框架结构 + 说话习惯）
 */
function parseSessionSummaryCard(raw) {
  if (!raw || !String(raw).trim()) return null;
  const text = String(raw).trim();
  const base = parseFeedbackCard(text);
  return {
    ...base,
    frame: pickField(text, 'FRAME'),
    struct: pickField(text, 'STRUCT'),
    reorg: pickField(text, 'REORG'),
    habit: pickField(text, 'HABIT'),
    cause: pickField(text, 'CAUSE'),
    improve: pickField(text, 'IMPROVE'),
    isSummary: true,
    raw: text
  };
}

/**
 * 发送实时反馈请求
 */
async function sendFeedback(text, settings, customPrompt, context = null) {
  const config = getProviderConfig(settings);
  const prompt = getRealtimePrompt(text, context, customPrompt);

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user }
  ];

  const result = await callAPI(config.endpoint, config.apiKey, config.model, messages, 450);
  return { raw: result, card: parseFeedbackCard(result) };
}

/**
 * 发送结束总结卡（考察点 + 框架/结构/重组）
 */
async function sendSessionSummary(fullText, settings, customPrompt, context = null) {
  const config = getProviderConfig(settings);
  const prompt = getSessionSummaryPrompt(fullText, context, customPrompt);

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user }
  ];

  const result = await callAPI(config.endpoint, config.apiKey, config.model, messages, 1000);
  return { raw: result, card: parseSessionSummaryCard(result) };
}

/**
 * 发送结束报告请求
 * @param {string} fullText - 完整文本
 * @param {Object} stats - 统计数据
 * @param {Object} settings - 用户设置
 * @returns {string} 报告文本
 */
async function sendReport(fullText, stats, settings, customPrompt) {
  const config = getProviderConfig(settings);
  const prompt = getReportPrompt(fullText, stats, customPrompt);

  const messages = [
    { role: 'system', content: prompt.system },
    { role: 'user', content: prompt.user }
  ];

  const result = await callAPI(config.endpoint, config.apiKey, config.model, messages, 8192);
  return result;
}

/**
 * 将AI返回的纯文本反馈格式化为HTML
 */
function formatFeedback(text) {
  // 简单处理：检测是否包含建议标记
  let html = text
    .replace(/→/g, '<span class="suggestion"> → </span>')
    .replace(/⚠️/g, '<span class="issue">⚠️</span>')
    .replace(/✓/g, '<span class="suggestion">✓</span>')
    .replace(/\n/g, '<br>');

  return html;
}

module.exports = { sendFeedback, sendSessionSummary, sendReport, parseFeedbackCard, parseSessionSummaryCard };
