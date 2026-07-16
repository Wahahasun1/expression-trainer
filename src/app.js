// 宇宙无敌表达训练系统 V2

class ExpressionTrainer {
  constructor() {
    this.isRecording = false;
    this.isPaused = false;
    this.startTime = null;
    this.pausedTime = 0;
    this.pauseStart = null;
    this.timerInterval = null;
    this.fullText = '';
    this.sentences = [];
    this.stats = { fillers: 0, hedges: 0, vagueWords: 0, totalWords: 0, duration: 0 };
    this.lastFeedbackText = '';
    this.lastReport = '';
    this.lastTipTypes = [];
    this._feedbackBusy = false;
    this.coachLog = []; // 实时教练评价记录，用于导出
    this.mediaRecorder = null;
    this.recordedChunks = [];
    this.recordingBlobUrl = null;
    this.playbackAudio = null;

    this.initElements();
    this.bindEvents();
  }

  initElements() {
    this.btnStart = document.getElementById('btn-start');
    this.btnPaste = document.getElementById('btn-paste');
    this.btnPause = document.getElementById('btn-pause');
    this.btnResume = document.getElementById('btn-resume');
    this.btnStop = document.getElementById('btn-stop');
    this.btnReport = document.getElementById('btn-report');
    this.btnReplay = document.getElementById('btn-replay');
    this.btnSettings = document.getElementById('btn-settings');
    this.btnCloseReport = document.getElementById('btn-close-report');
    this.btnClosePaste = document.getElementById('btn-close-paste');
    this.btnAnalyzePaste = document.getElementById('btn-analyze-paste');
    this.btnCopyText = document.getElementById('btn-copy-text');
    this.btnSaveText = document.getElementById('btn-save-text');
    this.btnClear = document.getElementById('btn-clear');
    this.btnCopyReport = document.getElementById('btn-copy-report');
    this.pasteModal = document.getElementById('paste-modal');
    this.pasteTextarea = document.getElementById('paste-textarea');
    this.timer = document.getElementById('timer');
    this.subtitleScroll = document.getElementById('subtitle-scroll');
    this.subtitleContainer = document.getElementById('subtitle-container');
    this.feedbackContent = document.getElementById('feedback-content');
    this.btnExportCoach = document.getElementById('btn-export-coach');
    this.reportModal = document.getElementById('report-modal');
    this.reportBody = document.getElementById('report-body');
    this.statFillers = document.getElementById('stat-fillers');
    this.statHedges = document.getElementById('stat-hedges');
    this.statVague = document.getElementById('stat-vague');
    this.statDensity = document.getElementById('stat-density');
  }

  bindEvents() {
    this.btnStart.addEventListener('click', () => this.startRecording());
    this.btnPaste.addEventListener('click', () => this.openPasteModal());
    this.btnPause.addEventListener('click', () => this.pauseRecording());
    this.btnResume.addEventListener('click', () => this.resumeRecording());
    this.btnStop.addEventListener('click', () => this.stopRecording());
    this.btnReplay.addEventListener('click', () => this.toggleReplay());
    this.btnReport.addEventListener('click', () => this.generateReport());
    this.btnSettings.addEventListener('click', () => window.api.openSettings());
    document.getElementById('btn-prompt-editor').addEventListener('click', () => window.api.openPromptEditor());
    this.btnCloseReport.addEventListener('click', () => this.reportModal.classList.add('hidden'));
    this.btnCopyReport.addEventListener('click', () => {
      const reportText = this.reportBody.innerText;
      navigator.clipboard.writeText(reportText).then(() => {
        this.btnCopyReport.textContent = '✅ 已复制';
        setTimeout(() => { this.btnCopyReport.textContent = '📋 复制全文'; }, 2000);
      });
    });
    this.btnClosePaste.addEventListener('click', () => this.pasteModal.classList.add('hidden'));
    this.btnAnalyzePaste.addEventListener('click', () => this.analyzePastedText());
    this.btnCopyText.addEventListener('click', () => this.copyOriginalText());
    this.btnSaveText.addEventListener('click', () => this.saveOriginalText());
    this.btnClear.addEventListener('click', () => this.clearAll());
    if (this.btnExportCoach) {
      this.btnExportCoach.addEventListener('click', () => this.exportCoachFeedback());
    }
  }

  // ===== 录制控制 =====

  async startRecording() {
    const initResult = await window.api.initASR();
    if (!initResult.success) {
      this.showError(`语音识别启动失败: ${initResult.error}`);
      return;
    }

    try {
      // 优先要单声道；不要强制约束采样率（浏览器常忽略，用硬件原生值更稳）
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }
      });
      this.audioContext = new AudioContext();
      const actualRate = this.audioContext.sampleRate;
      console.log(`[音频] AudioContext 采样率: ${actualRate}Hz（将交给 ASR 重采样到 16kHz）`);

      const source = this.audioContext.createMediaStreamSource(stream);
      this.audioProcessor = this.audioContext.createScriptProcessor(4096, 1, 1);

      // 避免并发 IPC：上一块还没识别完就丢弃后续块会卡顿，改为串行排队
      this._feedBusy = false;
      this.audioProcessor.onaudioprocess = async (e) => {
        if (!this.isRecording || this.isPaused || this._feedBusy) return;
        this._feedBusy = true;
        try {
          // 复制一份：inputBuffer 在回调后会被回收
          const samples = new Float32Array(e.inputBuffer.getChannelData(0));
          const result = await window.api.feedAudio(samples, actualRate);
          if (result) this.handleASRResult(result);
        } finally {
          this._feedBusy = false;
        }
      };

      source.connect(this.audioProcessor);
      // 静音连接到 destination，仅保证 ScriptProcessor 持续回调，避免麦克风回放到扬声器
      const mute = this.audioContext.createGain();
      mute.gain.value = 0;
      this.audioProcessor.connect(mute);
      mute.connect(this.audioContext.destination);
      this.mediaStream = stream;

      // 同步录音，结束后可回听
      this.startMediaRecorder(stream);
    } catch (err) {
      this.showError(`麦克风访问失败: ${err.message}`);
      return;
    }

    this.isRecording = true;
    this.isPaused = false;
    this.startTime = Date.now();
    this.pausedTime = 0;
    this.fullText = '';
    this.sentences = [];
    this.lastFeedbackText = '';
    // 新开录制不清空教练意见；只在点「清空」时清，方便结束后回看
    this.resetStats();
    this.subtitleContainer.innerHTML = '';

    // UI
    this.btnStart.classList.add('hidden');
    this.btnPause.classList.remove('hidden');
    this.btnStop.classList.remove('hidden');
    this.btnReport.classList.add('hidden');
    this.btnReplay.classList.add('hidden');
    this.btnResume.classList.add('hidden');
    this.timer.classList.add('active');

    this.timerInterval = setInterval(() => this.updateTimer(), 1000);
  }

  pauseRecording() {
    this.isPaused = true;
    this.pauseStart = Date.now();
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      this.mediaRecorder.pause();
    }
    this.btnPause.classList.add('hidden');
    this.btnResume.classList.remove('hidden');
    this.timer.classList.remove('active');
  }

  resumeRecording() {
    this.isPaused = false;
    this.pausedTime += Date.now() - this.pauseStart;
    this.pauseStart = null;
    if (this.mediaRecorder && this.mediaRecorder.state === 'paused') {
      this.mediaRecorder.resume();
    }
    this.btnResume.classList.add('hidden');
    this.btnPause.classList.remove('hidden');
    this.timer.classList.add('active');
  }

  async stopRecording() {
    // 先收尾录音（必须在停掉 track 之前），拿到可回听的音轨
    await this.stopMediaRecorder();

    if (this.audioProcessor) { this.audioProcessor.disconnect(); this.audioProcessor = null; }
    if (this.audioContext) { this.audioContext.close(); this.audioContext = null; }
    if (this.mediaStream) { this.mediaStream.getTracks().forEach(t => t.stop()); this.mediaStream = null; }

    // 吃掉句尾未定稿文本（否则常见「核心原因」只剩「核心原」）
    const stopResult = await window.api.stopASR();
    const trailing = (stopResult && stopResult.finalText || '').trim();
    if (trailing) {
      const already = this.fullText.includes(trailing) ||
        (this.sentences.length && this.sentences[this.sentences.length - 1] === trailing);
      if (!already) {
        this.handleASRResult({ text: trailing, isFinal: true });
      }
    }

    this.isRecording = false;
    this.isPaused = false;

    clearInterval(this.timerInterval);
    let totalPaused = this.pausedTime;
    if (this.pauseStart) totalPaused += Date.now() - this.pauseStart;
    this.stats.duration = Math.floor((Date.now() - this.startTime - totalPaused) / 1000);

    // UI：显示生成报告按钮，可翻阅字幕
    this.btnStop.classList.add('hidden');
    this.btnPause.classList.add('hidden');
    this.btnResume.classList.add('hidden');
    this.btnStart.classList.remove('hidden');
    this.timer.classList.remove('active');

    if (this.fullText.trim() || this.recordingBlobUrl) {
      this.btnReport.classList.toggle('hidden', !this.fullText.trim());
      this.btnCopyText.classList.toggle('hidden', !this.fullText.trim());
      this.btnSaveText.classList.toggle('hidden', !this.fullText.trim());
      this.btnClear.classList.remove('hidden');
    }
    if (this.recordingBlobUrl) {
      this.btnReplay.classList.remove('hidden');
      this.setReplayButtonState(false);
    }

    // 结束后生成「总结卡」：原有考察点 + 框架/结构 + 重组建议；保留至清空
    if (this.fullText.trim()) {
      this.markFeedbackSessionEnded();
      this.requestSessionSummary();
    }
  }

  /** 在反馈栏顶部标一下：本轮已结束，意见仍可回看 */
  markFeedbackSessionEnded() {
    const exists = this.feedbackContent.querySelector('.feedback-session-end');
    if (exists) exists.remove();
    const tip = document.createElement('div');
    tip.className = 'feedback-item feedback-session-end type-filler';
    tip.textContent = '本轮已结束 · 正在生成总结卡（考察点+框架结构）· 保留至「清空」';
    this.feedbackContent.insertBefore(tip, this.feedbackContent.firstChild);
  }

  // ===== 录音回听 =====

  startMediaRecorder(stream) {
    this.clearRecordingPlayback();
    this.recordedChunks = [];

    // macOS / Electron 常见可用格式；依次回退
    const mimeCandidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/mp4',
      ''
    ];
    const mimeType = mimeCandidates.find((t) => !t || MediaRecorder.isTypeSupported(t)) || '';
    try {
      this.mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch (err) {
      console.warn('[录音] MediaRecorder 不可用，无法回听:', err);
      this.mediaRecorder = null;
      return;
    }

    this.mediaRecorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.recordedChunks.push(e.data);
    };
    // 定期切片，暂停/崩溃时也不至于完全丢数据
    this.mediaRecorder.start(1000);
  }

  stopMediaRecorder() {
    return new Promise((resolve) => {
      const recorder = this.mediaRecorder;
      if (!recorder || recorder.state === 'inactive') {
        this.mediaRecorder = null;
        resolve();
        return;
      }

      recorder.onstop = () => {
        const type = recorder.mimeType || 'audio/webm';
        if (this.recordedChunks.length > 0) {
          const blob = new Blob(this.recordedChunks, { type });
          this.recordingBlobUrl = URL.createObjectURL(blob);
        }
        this.mediaRecorder = null;
        this.recordedChunks = [];
        resolve();
      };

      try {
        if (recorder.state === 'paused') recorder.resume();
        recorder.stop();
      } catch (err) {
        console.warn('[录音] 停止 MediaRecorder 失败:', err);
        this.mediaRecorder = null;
        resolve();
      }
    });
  }

  clearRecordingPlayback() {
    this.stopPlayback();
    if (this.recordingBlobUrl) {
      URL.revokeObjectURL(this.recordingBlobUrl);
      this.recordingBlobUrl = null;
    }
    this.recordedChunks = [];
    if (this.btnReplay) {
      this.btnReplay.classList.add('hidden');
      this.setReplayButtonState(false);
    }
  }

  setReplayButtonState(playing) {
    if (!this.btnReplay) return;
    this.btnReplay.classList.toggle('playing', playing);
    const icon = this.btnReplay.querySelector('.btn-icon-inner');
    const label = this.btnReplay.querySelector('.btn-label');
    if (icon) icon.textContent = playing ? '⏹️' : '🔊';
    if (label) label.textContent = playing ? '停止' : '回听';
  }

  toggleReplay() {
    if (!this.recordingBlobUrl) {
      this.showError('还没有可回听的录音，请先完成一次录制');
      return;
    }
    if (this.playbackAudio && !this.playbackAudio.paused) {
      this.stopPlayback();
      return;
    }

    this.stopPlayback();
    const audio = new Audio(this.recordingBlobUrl);
    this.playbackAudio = audio;
    this.setReplayButtonState(true);
    audio.onended = () => this.setReplayButtonState(false);
    audio.onerror = () => {
      this.setReplayButtonState(false);
      this.showError('回听播放失败');
    };
    audio.play().catch((err) => {
      this.setReplayButtonState(false);
      this.showError(`回听失败: ${err.message}`);
    });
  }

  stopPlayback() {
    if (this.playbackAudio) {
      this.playbackAudio.pause();
      this.playbackAudio.onended = null;
      this.playbackAudio.onerror = null;
      this.playbackAudio = null;
    }
    this.setReplayButtonState(false);
  }

  // ===== ASR结果处理 =====

  handleASRResult({ text, isFinal }) {
    if (isFinal) {
      this.sentences.push(text);
      this.fullText += text;
      this.analyzeCurrentSentence(text);

      // 每 45 字触发一次 AI 教练卡片（比以前更厚，频率略降避免刷屏）
      if (this.fullText.length - this.lastFeedbackText.length >= 45) {
        this.requestRealtimeFeedback();
      }
    }
    this.renderSubtitle(text, isFinal);
  }

  renderSubtitle(currentText, isFinal) {
    if (isFinal) {
      // 移除interim
      const interim = this.subtitleContainer.querySelector('.interim-line');
      if (interim) interim.remove();

      // 旧行变灰
      this.subtitleContainer.querySelectorAll('.subtitle-line:not(.old)').forEach(el => {
        el.classList.add('old');
      });

      // 新行
      const line = document.createElement('div');
      line.className = 'subtitle-line';
      line.innerHTML = this.highlightText(currentText);
      this.subtitleContainer.appendChild(line);
    } else {
      let interim = this.subtitleContainer.querySelector('.interim-line');
      if (!interim) {
        interim = document.createElement('div');
        interim.className = 'subtitle-line interim-line';
        this.subtitleContainer.appendChild(interim);
      }
      interim.textContent = currentText;
    }

    // 等布局完成后再滚，确保最后一行（含最后一个字）完整可见
    this.scrollSubtitleToBottom();
  }

  scrollSubtitleToBottom() {
    const el = this.subtitleScroll;
    if (!el) return;
    requestAnimationFrame(() => {
      const last = this.subtitleContainer?.lastElementChild;
      if (last && typeof last.scrollIntoView === 'function') {
        last.scrollIntoView({ block: 'end', behavior: 'auto' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    });
  }

  highlightText(text) {
    let result = text;
    const vagueWords = ['开心','难过','害怕','生气','不舒服','很好','很多','很快','很大','很小','好看','不好','喜欢','讨厌','觉得','想想'];
    vagueWords.forEach(w => {
      result = result.replace(new RegExp(w, 'g'), `<span class="vague">${w}</span>`);
    });
    const fillerPatterns = /(嗯|啊|呃|额|那个|就是|然后|这个|对吧|是吧|反正|基本上)/g;
    result = result.replace(fillerPatterns, '<span class="filler">$1</span>');
    const hedgePatterns = /(可能|也许|大概|应该|我觉得|好像|似乎|或许|不一定|差不多|感觉)/g;
    result = result.replace(hedgePatterns, '<span class="hedge">$1</span>');
    return result;
  }

  // ===== 分析 =====

  async analyzeCurrentSentence(text) {
    const analysis = await window.api.analyzeText(text);
    if (analysis) {
      this.stats.fillers += analysis.fillers.length;
      this.stats.hedges += analysis.hedges.length;
      this.stats.vagueWords += analysis.vagueWords.length;
      this.stats.totalWords += analysis.totalWords;
      this.updateStatsDisplay();
      // 词库层：给可执行的替换，而不是只报词名
      if (analysis.vagueWords && analysis.vagueWords.length > 0) {
        analysis.vagueWords.slice(0, 2).forEach(item => {
          const alts = item.alternatives.slice(0, 3).join(' / ');
          this.addFeedbackItem(`笼统词「${item.word}」→ 换成：${alts}`, 'vague');
        });
      }
      if (analysis.fillers && analysis.fillers.length >= 2) {
        const uniqueFillers = [...new Set(analysis.fillers.map(f => f.word))].slice(0, 3);
        this.addFeedbackItem(`填充词过多（${uniqueFillers.join('、')}）→ 想词时闭麦停顿 0.5 秒`, 'filler');
      }
      if (analysis.hedges && analysis.hedges.length >= 1) {
        const uniqueHedges = [...new Set(analysis.hedges.map(h => h.word))].slice(0, 2);
        this.addFeedbackItem(`犹豫「${uniqueHedges.join('」「')}」→ 删掉后直接下判断`, 'hedge');
      }
    }
  }

  updateStatsDisplay() {
    this.statFillers.textContent = this.stats.fillers;
    this.statHedges.textContent = this.stats.hedges;
    this.statVague.textContent = this.stats.vagueWords;
    if (this.stats.totalWords > 0) {
      const density = ((this.stats.totalWords - this.stats.fillers - this.stats.hedges) / this.stats.totalWords * 100).toFixed(0);
      this.statDensity.textContent = density + '%';
    }
  }

  // ===== 实时反馈 =====

  buildCoachContext() {
    let elapsedSec = this.stats.duration || 0;
    if (this.startTime && this.isRecording) {
      let paused = this.pausedTime || 0;
      if (this.isPaused && this.pauseStart) paused += Date.now() - this.pauseStart;
      elapsedSec = Math.floor((Date.now() - this.startTime - paused) / 1000);
    }
    return {
      elapsedSec,
      recentSentences: this.sentences.slice(-4),
      lastTipTypes: this.lastTipTypes.slice(-3),
      stats: {
        fillers: this.stats.fillers,
        hedges: this.stats.hedges,
        vagueWords: this.stats.vagueWords,
        totalWords: this.stats.totalWords
      }
    };
  }

  async requestRealtimeFeedback() {
    if (this._feedbackBusy || !this.fullText.trim()) return;
    this._feedbackBusy = true;
    this.lastFeedbackText = this.fullText;

    try {
      const result = await window.api.getRealtimeFeedback(this.fullText, this.buildCoachContext());
      if (result.success && result.card) {
        this.addCoachCard(result.card);
      } else if (result.success && result.feedback) {
        this.addCoachCard({
          type: '提醒',
          quote: '',
          why: String(result.feedback).trim(),
          fix: '',
          drill: ''
        });
      } else if (!result.success && result.error) {
        this.addFeedbackItem(`AI反馈失败：${result.error}`, 'filler');
      }
    } finally {
      this._feedbackBusy = false;
    }
  }

  /** 结束后的总结卡：考察点 + 框架/结构/重组 */
  async requestSessionSummary() {
    if (!this.fullText.trim()) return;
    // 总结可与实时反馈错峰；若忙则稍后再试一次
    if (this._feedbackBusy) {
      setTimeout(() => this.requestSessionSummary(), 800);
      return;
    }
    this._feedbackBusy = true;

    const loading = this.feedbackContent.querySelector('.feedback-session-end');
    if (loading) loading.textContent = '正在生成总结卡（考察点+框架+说话习惯）…';

    try {
      const result = await window.api.getSessionSummary(this.fullText, this.buildCoachContext());
      if (result.success && result.card) {
        this.addCoachCard({ ...result.card, isSummary: true });
        if (loading) loading.textContent = '本轮已结束 · 总结卡含框架/习惯诊断 · 保留至「清空」';
      } else if (!result.success && result.error) {
        this.addFeedbackItem(`总结卡失败：${result.error}`, 'filler');
        if (loading) loading.textContent = '本轮已结束 · 教练意见保留至「清空」';
      }
    } finally {
      this._feedbackBusy = false;
    }
  }

  escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  classifyCardType(typeLabel) {
    const t = String(typeLabel || '');
    if (t.includes('亮点') || t.includes('力量')) return 'good';
    if (t.includes('具象') || t.includes('跑题') || t.includes('书面')) return 'vague';
    if (t.includes('立场') || t.includes('节奏')) return 'hedge';
    if (t.includes('重复') || t.includes('结构')) return 'ai';
    return 'ai';
  }

  addCoachCard(card) {
    const typeLabel = (card.type || '结构').trim();
    const isSummary = !!(
      card.isSummary ||
      card.frame || card.struct || card.reorg ||
      card.habit || card.cause || card.improve
    );
    const dedupeKey = isSummary
      ? `summary|${typeLabel}|${card.frame}|${card.reorg}|${card.habit}`
      : `${typeLabel}|${card.quote}|${card.fix}`;
    const existing = Array.from(this.feedbackContent.children).slice(0, 2);
    if (existing.some(el => el.dataset.dedupe === dedupeKey)) return;

    if (!isSummary) {
      this.lastTipTypes.push(typeLabel);
      if (this.lastTipTypes.length > 6) this.lastTipTypes.shift();
    }

    const item = document.createElement('div');
    item.className = `feedback-card type-${this.classifyCardType(typeLabel)}${isSummary ? ' is-summary' : ''}`;
    item.dataset.dedupe = dedupeKey;

    const rows = [];
    const title = isSummary ? `总结 · ${typeLabel}` : typeLabel;
    rows.push(`<div class="fc-type">${this.escapeHtml(title)}</div>`);
    if (card.quote) {
      rows.push(`<div class="fc-quote">「${this.escapeHtml(card.quote)}」</div>`);
    }
    if (card.why) {
      rows.push(`<div class="fc-why">${this.escapeHtml(card.why)}</div>`);
    }
    if (card.fix) {
      rows.push(`<div class="fc-fix"><span>改写</span>${this.escapeHtml(card.fix)}</div>`);
    }
    if (card.drill) {
      rows.push(`<div class="fc-drill"><span>立刻练</span>${this.escapeHtml(card.drill)}</div>`);
    }

    const hasStructure = card.frame || card.struct || card.reorg;
    const hasHabit = card.habit || card.cause || card.improve;
    if (isSummary && (hasStructure || hasHabit)) {
      if (hasStructure) {
        rows.push('<div class="fc-divider"></div>');
        if (card.frame) {
          rows.push(`<div class="fc-frame"><span>框架</span>${this.escapeHtml(card.frame)}</div>`);
        }
        if (card.struct) {
          rows.push(`<div class="fc-struct"><span>结构</span>${this.escapeHtml(card.struct)}</div>`);
        }
        if (card.reorg) {
          rows.push(
            `<div class="fc-reorg"><span>重组</span>${this.escapeHtml(card.reorg).replace(/\n/g, '<br>')}</div>`
          );
        }
      }
      if (hasHabit) {
        rows.push('<div class="fc-divider"></div>');
        rows.push('<div class="fc-section-label">说话习惯</div>');
        if (card.habit) {
          rows.push(
            `<div class="fc-habit"><span>特点</span>${this.escapeHtml(card.habit).replace(/\n/g, '<br>')}</div>`
          );
        }
        if (card.cause) {
          rows.push(
            `<div class="fc-cause"><span>原因</span>${this.escapeHtml(card.cause).replace(/\n/g, '<br>')}</div>`
          );
        }
        if (card.improve) {
          rows.push(
            `<div class="fc-improve"><span>改进</span>${this.escapeHtml(card.improve).replace(/\n/g, '<br>')}</div>`
          );
        }
      }
    }
    item.innerHTML = rows.join('');

    // 写入导出日志（新卡在前，与 UI 一致）
    this.coachLog.unshift({
      kind: isSummary ? 'summary' : 'realtime',
      type: typeLabel,
      quote: card.quote || '',
      why: card.why || '',
      fix: card.fix || '',
      drill: card.drill || '',
      frame: card.frame || '',
      struct: card.struct || '',
      reorg: card.reorg || '',
      habit: card.habit || '',
      cause: card.cause || '',
      improve: card.improve || '',
      at: new Date().toISOString()
    });
    if (this.coachLog.length > 40) this.coachLog.length = 40;
    this.updateCoachExportButton();

    // 总结卡插到「本轮已结束」提示下方，其余实时卡仍插顶部
    const endTip = this.feedbackContent.querySelector('.feedback-session-end');
    if (isSummary && endTip && endTip.nextSibling) {
      this.feedbackContent.insertBefore(item, endTip.nextSibling);
    } else if (isSummary && endTip) {
      endTip.after(item);
    } else {
      this.feedbackContent.insertBefore(item, this.feedbackContent.firstChild);
    }
    while (this.feedbackContent.children.length > 10) {
      this.feedbackContent.removeChild(this.feedbackContent.lastChild);
    }
  }

  addFeedbackItem(text, type = 'ai') {
    // 词库短提醒仍用轻量条目；AI 教练用 addCoachCard
    const existing = Array.from(this.feedbackContent.children).slice(0, 3);
    if (existing.some(el => el.textContent === text)) return;

    this.coachLog.unshift({
      kind: 'lexicon',
      type: type || 'ai',
      text: String(text || ''),
      at: new Date().toISOString()
    });
    if (this.coachLog.length > 40) this.coachLog.length = 40;
    this.updateCoachExportButton();

    const item = document.createElement('div');
    item.className = `feedback-item type-${type}`;
    item.textContent = text;
    this.feedbackContent.insertBefore(item, this.feedbackContent.firstChild);
    while (this.feedbackContent.children.length > 8) {
      this.feedbackContent.removeChild(this.feedbackContent.lastChild);
    }
  }

  updateCoachExportButton() {
    if (!this.btnExportCoach) return;
    const has = this.coachLog.length > 0;
    this.btnExportCoach.classList.toggle('hidden', !has);
  }

  buildCoachExportMarkdown() {
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 8);
    const lines = [];
    lines.push('# 实时教练评价导出');
    lines.push('');
    lines.push(`**导出时间**: ${dateStr} ${timeStr}`);
    lines.push(`**时长**: ${this.stats.duration || 0} 秒`);
    lines.push(`**总字数**: ${this.stats.totalWords || 0}`);
    lines.push(`**填充词/犹豫词/笼统词**: ${this.stats.fillers || 0} / ${this.stats.hedges || 0} / ${this.stats.vagueWords || 0}`);
    lines.push('');

    if (this.fullText.trim()) {
      lines.push('## 本轮原文');
      lines.push('');
      lines.push(this.fullText.trim());
      lines.push('');
    }

    lines.push('## 教练评价');
    lines.push('');

    if (!this.coachLog.length) {
      lines.push('_暂无教练评价_');
      lines.push('');
    } else {
      this.coachLog.forEach((entry, i) => {
        const n = i + 1;
        if (entry.kind === 'lexicon') {
          lines.push(`### ${n}. 词库提醒（${entry.type}）`);
          lines.push('');
          lines.push(entry.text);
          lines.push('');
          return;
        }
        const title = entry.kind === 'summary' ? `总结 · ${entry.type}` : entry.type;
        lines.push(`### ${n}. ${title}`);
        lines.push('');
        if (entry.quote) lines.push(`- **引用**: 「${entry.quote}」`);
        if (entry.why) lines.push(`- **点评**: ${entry.why}`);
        if (entry.fix) lines.push(`- **改写**: ${entry.fix}`);
        if (entry.drill) lines.push(`- **立刻练**: ${entry.drill}`);
        if (entry.frame) lines.push(`- **框架**: ${entry.frame}`);
        if (entry.struct) lines.push(`- **结构**: ${entry.struct}`);
        if (entry.reorg) lines.push(`- **重组**: ${entry.reorg}`);
        if (entry.habit) lines.push(`- **习惯特点**: ${entry.habit}`);
        if (entry.cause) lines.push(`- **底层原因**: ${entry.cause}`);
        if (entry.improve) lines.push(`- **改进方式**: ${entry.improve}`);
        lines.push('');
      });
    }

    return lines.join('\n');
  }

  async exportCoachFeedback() {
    if (!this.coachLog.length) {
      this.showError('还没有可导出的教练评价');
      return;
    }
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 5).replace(':', '');
    const filename = `教练评价-${dateStr}-${timeStr}.md`;
    const markdown = this.buildCoachExportMarkdown();

    try {
      const result = await window.api.saveFile(markdown, filename);
      if (result.success) {
        const old = this.btnExportCoach.textContent;
        this.btnExportCoach.textContent = '已导出';
        setTimeout(() => { this.btnExportCoach.textContent = old || '导出'; }, 1800);
      }
    } catch (e) {
      this.showError('导出失败: ' + e.message);
    }
  }

  // ===== 报告 =====

  async generateReport() {
    this.reportBody.innerHTML = '<p style="text-align:center;color:#666;padding:40px;">正在生成报告...</p>';
    this.reportModal.classList.remove('hidden');

    const result = await window.api.getFinalReport({
      fullText: this.fullText,
      stats: this.stats
    });

    if (result.success) {
      this.lastReport = result.report;
      this.renderReport(result.report);
    } else {
      this.reportBody.innerHTML = `<p style="color:#ff6b6b;">生成失败: ${result.error}</p>`;
    }
  }

  renderReport(report) {
    const html = this.markdownToReportHtml(report);

    this.reportBody.innerHTML = `
      <div class="report-toolbar">
        <button id="btn-save-report" class="btn-save-report">💾 保存为 Markdown</button>
      </div>
      <div class="report-content">${html}</div>
    `;

    document.getElementById('btn-save-report').addEventListener('click', () => this.saveReport());
  }

  /** 把报告 Markdown 转成带层次的 HTML（避免全文同色） */
  markdownToReportHtml(md) {
    const text = String(md || '').replace(/\r\n/g, '\n').trim();
    if (!text) return '<p class="report-p">（空报告）</p>';

    const lines = text.split('\n');
    const blocks = [];
    let i = 0;

    const inline = (s) => this.escapeHtml(s)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/「([^」]+)」/g, '<span class="report-quote">「$1」</span>')
      .replace(/"([^"]{2,80})"/g, '<span class="report-quote">"$1"</span>')
      // 分数高亮：65 分 / 65分
      .replace(/(\d{1,3})\s*分/g, '<span class="report-score">$1 分</span>');

    while (i < lines.length) {
      const raw = lines[i];
      const line = raw.trim();

      if (!line) { i += 1; continue; }

      // 标题
      let m;
      if ((m = line.match(/^###\s+(.+)$/))) {
        blocks.push(`<h3 class="report-h3">${inline(m[1])}</h3>`);
        i += 1;
        continue;
      }
      if ((m = line.match(/^##\s+(.+)$/))) {
        const title = m[1];
        const isFanwen = /范文|最佳优化/.test(title);
        blocks.push(`<h2 class="report-h2${isFanwen ? ' report-h2-fanwen' : ''}">${inline(title)}</h2>`);
        i += 1;
        continue;
      }
      if ((m = line.match(/^#\s+(.+)$/))) {
        blocks.push(`<p class="report-lead">${inline(m[1])}</p>`);
        i += 1;
        continue;
      }

      // 引用块
      if (line.startsWith('>')) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        blocks.push(`<blockquote class="report-bq">${inline(quoteLines.join('\n')).replace(/\n/g, '<br>')}</blockquote>`);
        continue;
      }

      // 无序/有序列表
      if (/^[-*•]\s+/.test(line) || /^\d+[.)、]\s+/.test(line)) {
        const items = [];
        const ordered = /^\d+[.)、]\s+/.test(line);
        while (i < lines.length) {
          const t = lines[i].trim();
          if (!t) break;
          const um = t.match(/^[-*•]\s+(.+)$/);
          const om = t.match(/^\d+[.)、]\s+(.+)$/);
          if (!um && !om) break;
          items.push(`<li>${inline((um || om)[1])}</li>`);
          i += 1;
        }
        blocks.push(ordered
          ? `<ol class="report-ol">${items.join('')}</ol>`
          : `<ul class="report-ul">${items.join('')}</ul>`);
        continue;
      }

      // 简单表格：连续 |...| 行
      if (line.startsWith('|') && line.endsWith('|')) {
        const rows = [];
        while (i < lines.length && lines[i].trim().startsWith('|')) {
          const row = lines[i].trim();
          if (/^\|[\s:-|]+\|$/.test(row)) { i += 1; continue; } // 分隔行
          const cells = row.slice(1, -1).split('|').map((c) => c.trim());
          rows.push(cells);
          i += 1;
        }
        if (rows.length) {
          const [head, ...body] = rows;
          const thead = `<tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr>`;
          const tbody = body.map((r) =>
            `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`
          ).join('');
          blocks.push(`<table class="report-table"><thead>${thead}</thead><tbody>${tbody}</tbody></table>`);
        }
        continue;
      }

      // 普通段落（合并连续非空、非结构行）
      const para = [];
      while (i < lines.length) {
        const t = lines[i].trim();
        if (!t) break;
        if (/^#{1,3}\s/.test(t) || t.startsWith('>') || /^[-*•]\s+/.test(t) ||
            /^\d+[.)、]\s+/.test(t) || (t.startsWith('|') && t.endsWith('|'))) break;
        para.push(t);
        i += 1;
      }
      const joined = para.join(' ');
      // 开场问候单独样式
      if (/宇宙无敌少女/.test(joined) && blocks.length === 0) {
        blocks.push(`<p class="report-lead">${inline(joined)}</p>`);
      } else {
        blocks.push(`<p class="report-p">${inline(joined)}</p>`);
      }
    }

    return blocks.join('\n');
  }

  async saveReport() {
    if (!this.lastReport) return;
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 5).replace(':', '');
    const markdown = `# 表达训练报告\n\n**日期**: ${dateStr}  \n**时长**: ${this.stats.duration}秒  \n**总字数**: ${this.stats.totalWords}  \n\n---\n\n## 完整原文\n\n${this.fullText}\n\n---\n\n${this.lastReport}`;
    const filename = `表达训练-${dateStr}-${timeStr}.md`;

    try {
      const result = await window.api.saveFile(markdown, filename);
      if (result.success) {
        const btn = document.getElementById('btn-save-report');
        btn.textContent = '✓ 已保存';
        btn.style.background = '#333';
        setTimeout(() => { btn.textContent = '💾 保存为 Markdown'; btn.style.background = '#E5007E'; }, 2000);
      }
    } catch (e) {
      alert('保存失败: ' + e.message);
    }
  }

  // ===== 工具 =====

  updateTimer() {
    let totalPaused = this.pausedTime;
    if (this.pauseStart) totalPaused += Date.now() - this.pauseStart;
    const elapsed = Math.floor((Date.now() - this.startTime - totalPaused) / 1000);
    const minutes = Math.floor(elapsed / 60).toString().padStart(2, '0');
    const seconds = (elapsed % 60).toString().padStart(2, '0');
    this.timer.textContent = `${minutes}:${seconds}`;
  }

  resetStats() {
    this.stats = { fillers: 0, hedges: 0, vagueWords: 0, totalWords: 0, duration: 0 };
    this.updateStatsDisplay();
    // 注意：不要在这里清空实时教练——统计归零 ≠ 意见清零
  }

  showError(msg) {
    const line = document.createElement('div');
    line.className = 'subtitle-line';
    line.style.color = '#ff6b6b';
    line.textContent = msg;
    this.subtitleContainer.appendChild(line);
  }

  // ===== 复制 & 保存原文 & 清空 =====

  copyOriginalText() {
    if (!this.fullText.trim()) return;
    navigator.clipboard.writeText(this.fullText).then(() => {
      this.btnCopyText.querySelector('.btn-label').textContent = '✓ 已复制';
      setTimeout(() => { this.btnCopyText.querySelector('.btn-label').textContent = '复制原文'; }, 1500);
    });
  }

  async saveOriginalText() {
    if (!this.fullText.trim()) return;
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    const timeStr = now.toTimeString().slice(0, 5).replace(':', '');
    const markdown = `# 表达训练原文\n\n**日期**: ${dateStr}\n\n---\n\n${this.fullText}`;
    const filename = `原文-${dateStr}-${timeStr}.md`;

    try {
      const result = await window.api.saveFile(markdown, filename);
      if (result.success) {
        this.btnSaveText.querySelector('.btn-label').textContent = '✓ 已保存';
        setTimeout(() => { this.btnSaveText.querySelector('.btn-label').textContent = '保存原文'; }, 2000);
      }
    } catch (e) {
      alert('保存失败: ' + e.message);
    }
  }

  clearAll() {
    this.clearRecordingPlayback();
    this.fullText = '';
    this.sentences = [];
    this.lastReport = '';
    this.lastFeedbackText = '';
    this.lastTipTypes = [];
    this.coachLog = [];
    this.subtitleContainer.innerHTML = '<div class="subtitle-line hint">点击下方按钮开始说话</div>';
    // 唯一清空教练意见的入口
    this.feedbackContent.innerHTML = '';
    this.updateCoachExportButton();
    this.resetStats();
    this.timer.textContent = '00:00';
    this.timer.classList.remove('active');
    this.btnReport.classList.add('hidden');
    this.btnCopyText.classList.add('hidden');
    this.btnSaveText.classList.add('hidden');
    this.btnClear.classList.add('hidden');
  }

  // ===== 粘贴逐字稿分析 =====

  openPasteModal() {
    this.pasteTextarea.value = '';
    this.pasteModal.classList.remove('hidden');
    this.pasteTextarea.focus();
  }

  async analyzePastedText() {
    const text = this.pasteTextarea.value.trim();
    if (!text) return;

    // 关闭粘贴弹窗
    this.pasteModal.classList.add('hidden');

    // 把文本显示到字幕区（高亮标记）
    this.subtitleContainer.innerHTML = '';
    this.fullText = text;
    this.resetStats();

    // 按句号/问号/感叹号/换行分句
    const sentences = text.split(/(?<=[。！？\n])/g).filter(s => s.trim());
    this.sentences = sentences;

    for (const sentence of sentences) {
      const line = document.createElement('div');
      line.className = 'subtitle-line';
      line.innerHTML = this.highlightText(sentence.trim());
      this.subtitleContainer.appendChild(line);

      // 词库分析
      const analysis = await window.api.analyzeText(sentence);
      if (analysis) {
        this.stats.fillers += analysis.fillers.length;
        this.stats.hedges += analysis.hedges.length;
        this.stats.vagueWords += analysis.vagueWords.length;
        this.stats.totalWords += analysis.totalWords;
      }
    }

    this.stats.duration = 0; // 粘贴模式没有时长
    this.updateStatsDisplay();

    // 粘贴分析：只重置统计展示，保留/重建意见——先清空再请求本轮教练意见
    this.feedbackContent.innerHTML = '';
    this.lastTipTypes = [];
    this.lastFeedbackText = '';
    this.coachLog = [];
    this.updateCoachExportButton();

    // 显示操作按钮
    this.btnReport.classList.remove('hidden');
    this.btnCopyText.classList.remove('hidden');
    this.btnSaveText.classList.remove('hidden');
    this.btnClear.classList.remove('hidden');

    // 请求AI语境化反馈
    this.requestRealtimeFeedback();
  }
}

document.addEventListener('DOMContentLoaded', () => { new ExpressionTrainer(); });
