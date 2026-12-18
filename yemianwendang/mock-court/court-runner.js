import { parseSSE } from './sse-parser.js';

// 清洗模型返回的文本：剔除不可见控制字符，避免污染聊天记录与 TTS 文本
function sanitizeText(text) {
  return String(text || '').replace(/[\x00-\x09\x0B-\x1F\x7F-\x9F]/g, '').trim();
}

const state = {
  caseText: '',
  mode: 'auto',           // 'auto' | 'role' | 'interactive'
  fixedUserRole: 'none',  // role 模式下用户扮演的角色
  globalMemory: '',
  interruptRequested: false, // 呼叫审判长（AI 审判长质询）
  interruptMode: 'ai',
  cancelled: false,
  abortController: null,
  steps: [],              // 完整庭审步骤表（中止后恢复庭审时复用）
  stepIndex: 0,           // 当前进行到第几步
  runId: 0,               // 当前运行批次；中止/恢复时递增，旧流程立即失效
};

// 中止整场庭审：置位取消标记并中断进行中的请求
export function stopCourt() {
  state.cancelled = true;
  state.runId += 1; // 让仍在 await 里的旧流程立刻失效，避免恢复后新旧流程并行
  state.interruptRequested = false;
  state.interruptMode = 'ai';
  if (state.abortController) {
    try {
      state.abortController.abort();
    } catch (e) {}
  }
}

// 用户点击「呼叫审判长」时置位，由 AI 审判长介入质询
export function requestJudgeInterrupt(mode = 'ai') {
  state.interruptRequested = true;
  state.interruptMode = 'ai';
}

async function maybeJudgeInterrupt(currentRoleKey, myRun) {
  if (state.cancelled || state.runId !== myRun || !state.interruptRequested || currentRoleKey === 'judge') return;
  state.interruptRequested = false;
  state.interruptMode = 'ai';
  if (window.onInterruptState) window.onInterruptState(false);
  await executeStep('judge', '庭审干预', `【当前阶段：庭审干预】\n请结合当前庭审进展，向双方进行质询。\n{context}`, false, myRun);
}

async function callBot(roleKey, prompt, onDelta) {
  const controller = new AbortController();
  state.abortController = controller;

  try {
    const resp = await fetch('/api/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: roleKey, message: prompt }),
      signal: controller.signal,
    });

    if (!resp.ok) throw new Error(`对话请求失败（${resp.status}）`);

    let accumulated = '';
    let errorText = '';

    await parseSSE(resp.body, ({ event, data, done }) => {
      if (done) return;

      // 后端 TTS/兼容写法：event: error
      if (event === 'error') {
        errorText = (data && data.msg) || '对话请求失败';
        return;
      }

      // 后端约定：data: {"error": "..."}
      if (data && data.error) {
        errorText = data.error;
        return;
      }

      // 后端约定：data: {"content": "..."}，只把纯增量交给打字机
      if (data && data.content) {
        accumulated += data.content;
        if (onDelta) onDelta(data.content);
      }
    });

    accumulated = sanitizeText(accumulated);
    if (errorText) throw new Error(errorText);
    return accumulated;
  } catch (e) {
    if (state.cancelled) return ''; // 用户中止庭审
    throw e;
  } finally {
    if (state.abortController === controller) state.abortController = null;
  }
}

function remember(displayRole, stepName, text) {
  state.globalMemory += `\n[${displayRole} - ${stepName}]: ${text}`;
  const MAX_MEMORY_LENGTH = 1500;
  if (state.globalMemory.length > MAX_MEMORY_LENGTH) {
    const recentMemory = state.globalMemory.slice(-1200);
    state.globalMemory = `[案情简介]：${state.caseText}\n...[中间庭审记录已省略]...` + recentMemory;
  }
}

async function executeStep(roleKey, stepName, promptTemplate, _noTakeover, myRun) {
  if (state.cancelled || state.runId !== myRun) return '';
  const roleNameMap = { clerk: '书记员', plaintiff: '原告/原告代理人', defendant: '被告/被告代理人', judge: '审判长' };
  const displayRole = roleNameMap[roleKey];

  // —— 判断是否由用户接管发言 ——
  // 模式2（第一人称控辩）：轮到用户扮演的角色时由用户发言
  // 模式3（动态实时接管）：每个角色发言前都询问用户是否接管
  let shouldAskUser = false;
  if (state.mode === 'role' && state.fixedUserRole === roleKey) {
    shouldAskUser = true;
  } else if (state.mode === 'interactive') {
    shouldAskUser = true;
  }

  if (shouldAskUser && window.onAskTakeover) {
    const userInput = await window.onAskTakeover(displayRole, stepName);
    if (state.cancelled || state.runId !== myRun) return '';
    if (userInput !== null) {
      const text = userInput.trim();
      if (window.onRealtimeStart) window.onRealtimeStart(displayRole, stepName, true);
      if (window.onRealtimeUpdate) window.onRealtimeUpdate(text);
      remember(displayRole, stepName, text);
      if (window.onMessageDone) window.onMessageDone();
      if (window.onSpeechDone) window.onSpeechDone(roleKey, text);
      await maybeJudgeInterrupt(roleKey, myRun);
      return text;
    }
    // 用户跳过 → 交由 AI 发言
  }

  const prompt = promptTemplate.replace('{context}', state.globalMemory);

  if (window.onRealtimeStart) window.onRealtimeStart(displayRole, stepName, false);

  let text = await callBot(roleKey, prompt, (delta) => {
    if (window.onRealtimeUpdate) window.onRealtimeUpdate(delta);
  });

  if (state.cancelled || state.runId !== myRun) return '';

  remember(displayRole, stepName, text);

  if (window.onMessageDone) window.onMessageDone();
  if (window.onSpeechDone) window.onSpeechDone(roleKey, text);
  await maybeJudgeInterrupt(roleKey, myRun);
  return text;
}

function buildSteps(caseText, debateRounds) {
  const steps = [];
  const push = (roleKey, stepName, prompt) => steps.push({ roleKey, stepName, prompt });

  // 阶段一：开庭准备
  push('clerk', '开庭准备', `【当前阶段：开庭准备】\n请宣读法庭纪律。案情简述：${caseText}`);

  // 阶段二：法庭调查
  push('plaintiff', '宣读起诉书', `【当前阶段：法庭调查-宣读起诉书】\n请宣读起诉书。\n{context}`);
  push('defendant', '答辩意见', `【当前阶段：法庭调查-答辩意见】\n请发表答辩意见。\n{context}`);

  // 阶段三：举证质证
  push('plaintiff', '质证', `【当前阶段：举证质证】\n请针对被告的答辩出示证据。\n{context}`);
  push('defendant', '质证', `【当前阶段：举证质证】\n请针对原告出示的证据发表质证意见。\n{context}`);

  // 阶段四：归纳争议焦点
  push('judge', '归纳争议焦点', `【当前阶段：归纳争议焦点】\n请根据双方发言归纳争议焦点。\n{context}`);

  // 阶段五：法庭辩论
  push('plaintiff', '辩论-陈述意见', `【当前阶段：辩论-陈述意见】\n请针对焦点陈述意见。\n{context}`);
  push('defendant', '辩论-陈述意见', `【当前阶段：辩论-陈述意见】\n请针对焦点陈述意见。\n{context}`);

  // 辩论循环（轮数由用户设定）
  for (let round = 1; round <= debateRounds; round++) {
    push('plaintiff', `辩论-第${round}轮交锋`, `【当前阶段：辩论-第${round}轮焦点交锋】\n请反驳被告。\n{context}`);
    push('defendant', `辩论-第${round}轮交锋`, `【当前阶段：辩论-第${round}轮焦点交锋】\n请反驳原告。\n{context}`);
  }

  push('plaintiff', '辩论-最后意见', `【当前阶段：辩论-最后意见】\n请发表最后意见。\n{context}`);
  push('defendant', '辩论-最后意见', `【当前阶段：辩论-最后意见】\n请发表最后意见。\n{context}`);

  // 阶段六：宣判
  push('judge', '评议与宣判', `【当前阶段：评议与宣判】\n请宣读判决结果及理由。\n{context}`);
  return steps;
}

// 是否存在可继续的庭审（中止后未播完的步骤）
export function canResume() {
  return state.steps.length > 0 && state.stepIndex < state.steps.length;
}

export async function runCourt({ caseText, onMessage, onAskTakeover, mode = 'auto', userRole = 'none', debateRounds = 2, onSpeechDone, resume = false }) {
  if (!resume) {
    state.caseText = caseText;
    state.mode = mode;
    state.fixedUserRole = userRole;
    state.globalMemory = `案情简介：${caseText}`;
    state.steps = buildSteps(caseText, debateRounds);
    state.stepIndex = 0;
  }
  state.interruptRequested = false;
  state.cancelled = false;
  state.abortController = null;
  const myRun = ++state.runId; // 本次运行批次

  window.onAskTakeover = onAskTakeover;
  window.onRealtimeStart = (role, step, takeover) => onMessage('start', { role, step, takeover: !!takeover, content: '' });
  window.onRealtimeUpdate = (partial) => onMessage('update', { content: partial });
  window.onMessageDone = () => onMessage('done', {});
  window.onSpeechDone = onSpeechDone || null;

  while (state.stepIndex < state.steps.length) {
    if (state.cancelled || state.runId !== myRun) return;
    const s = state.steps[state.stepIndex];
    await executeStep(s.roleKey, s.stepName, s.prompt, false, myRun);
    if (state.cancelled || state.runId !== myRun) return; // 中止时保留当前步骤，恢复庭审时从这里继续
    state.stepIndex += 1;
  }
}
