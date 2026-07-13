const ACTOR_ID = 'user-self';
const DEFAULT_TIMEOUT_MS = 10_000;
const clone = (value) => JSON.parse(JSON.stringify(value));

function newIdempotencyKey(prefix) {
  return `${prefix}:${crypto.randomUUID()}`;
}

export async function apiRequest(path, {
  method = 'GET',
  body,
  idempotencyKey,
  actorId = ACTOR_ID,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  fetchImpl = fetch
} = {}) {
  const headers = { Accept: 'application/json', 'X-Demo-Actor-Id': actorId };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetchImpl(path, {
      method,
      headers,
      signal: controller.signal,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch (cause) {
    const timedOut = cause?.name === 'AbortError';
    const error = new Error(timedOut ? '请求超时，请检查网络后重试。' : '无法连接用药助手本地服务，请稍后重试。');
    error.code = timedOut ? 'request-timeout' : 'network-unavailable';
    error.status = 0;
    throw error;
  } finally {
    globalThis.clearTimeout(timer);
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || '用药助手本地服务暂时不可用。');
    error.code = payload?.error?.code || 'api-error';
    error.status = response.status;
    error.details = payload?.error?.details;
    throw error;
  }
  return payload;
}

const manualAliases = {
  'manual-amoxicillin': '6501a6b2d0852021cea1334b',
  'manual-amlodipine': '6501e4ced0852021cea740e9',
  'manual-metformin': '59c9e4280b5bad59f4329882'
};

export const medicationApiAdapter = {
  async getServicePeople() {
    return clone((await apiRequest('/api/service-people')).data || []);
  },
  async verifyFamilyAccess(personId) {
    try {
      return clone((await apiRequest(`/api/service-people/${encodeURIComponent(personId)}/verify-access`, { method: 'POST' })).data);
    } catch (error) {
      if (error.code === 'family-authorization-invalid') {
        return { ok: false, reason: 'authorization-expired', cacheCleared: true, messagesStopped: true };
      }
      throw error;
    }
  },
  async getMedications(personId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/medications`)).data || []);
  },
  async getMedication(personId, medicationId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/medications/${encodeURIComponent(medicationId)}`)).data || null);
  },
  async getPersonalReminders(personId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/personal-reminders`)).data || []);
  },
  async getToday(personId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/today`)).data || []);
  },
  async getRecords(personId, days = 7) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/records?days=${days}`)).data);
  },
  async searchManuals(query, page = 1) {
    const payload = await apiRequest(`/api/drug-manuals/search?q=${encodeURIComponent(String(query || '').trim())}&page=${page}&maxResult=10`);
    return clone({ items: payload.items || [], total: payload.total || 0, page: payload.page || page });
  },
  async getManual(id) {
    const upstreamId = manualAliases[id] || (String(id).startsWith('showapi:') ? String(id).slice('showapi:'.length) : null);
    if (!upstreamId) return null;
    return clone((await apiRequest(`/api/drug-manuals/detail/${encodeURIComponent(upstreamId)}`)).item || null);
  },
  async saveReminder(personId, medicationId, plan) {
    const payload = await apiRequest(
      `/api/subjects/${encodeURIComponent(personId)}/hospital-medications/${encodeURIComponent(medicationId)}/reminder-plan`,
      {
        method: 'PUT',
        idempotencyKey: newIdempotencyKey('hospital-plan'),
        body: {
          start: plan.start,
          end: plan.end,
          schedules: plan.times.map((time) => ({ time })),
          highRiskConfirmed: Boolean(plan.highRiskConfirmed),
          ...(plan.version ? { version: plan.version } : {})
        }
      }
    );
    return { ok: true, reminder: clone(payload.data), messageResult: 'mock-outbox-pending' };
  },
  async createPersonalReminder(personId, plan) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/personal-reminders`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('personal-create'),
      body: plan
    })).data);
  },
  async updatePersonalReminder(personId, reminderId, plan) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/personal-reminders/${encodeURIComponent(reminderId)}`, {
      method: 'PUT',
      idempotencyKey: newIdempotencyKey('personal-update'),
      body: plan
    })).data);
  },
  async setPersonalReminderStatus(personId, reminderId, status, version) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/personal-reminders/${encodeURIComponent(reminderId)}/status`, {
      method: 'PATCH',
      idempotencyKey: newIdempotencyKey('personal-status'),
      body: { status, version }
    })).data);
  },
  async deletePersonalReminder(personId, reminderId, version) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/personal-reminders/${encodeURIComponent(reminderId)}`, {
      method: 'DELETE',
      idempotencyKey: newIdempotencyKey('personal-delete'),
      body: { version }
    })).data);
  },
  async recordReminderAction({ personId, instanceId, action, delayMinutes, reason, pauseUntil }) {
    return clone((await apiRequest(
      `/api/subjects/${encodeURIComponent(personId)}/reminder-instances/${encodeURIComponent(instanceId)}/actions`,
      {
        method: 'POST',
        idempotencyKey: newIdempotencyKey('reminder-action'),
        body: { action, ...(delayMinutes ? { delayMinutes } : {}), ...(reason ? { reason } : {}), ...(pauseUntil ? { pauseUntil } : {}) }
      }
    )).data);
  },
  async getMessages(personId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/messages`)).data || []);
  },
  async retryMessage(personId, outboxId) {
    return clone((await apiRequest(`/api/subjects/${encodeURIComponent(personId)}/messages/${encodeURIComponent(outboxId)}/retry`, {
      method: 'POST',
      idempotencyKey: newIdempotencyKey('message-retry')
    })).data);
  },
  getFeedbackTarget(context) {
    return {
      route: '/pages/feedback/index',
      query: { source: 'medication-assistant', issueType: context.issueType || 'data-or-page', recordRef: context.recordRef || 'none' },
      excludedFields: ['姓名', '药品名称', '剂量', '处方内容']
    };
  }
};

export const scenarioCatalog = [
  { id: 'normal', label: '正常主流程', hint: '本人同日多次用药与提醒' },
  { id: 'pending-reminder', label: '提醒待确认', hint: '演示医院计划确认与启用' },
  { id: 'multi-schedule', label: '同日多次计划', hint: '处理当前任务后自动展示下一条' },
  { id: 'family', label: '家属代管', hint: '切换母亲并显示代记' },
  { id: 'auth-expired', label: '授权失效', hint: '停止访问、消息与缓存' },
  { id: 'data-missing', label: '医嘱缺失', hint: '阻止自动生成提醒' },
  { id: 'withdrawn', label: '撤方/停药', hint: '旧提醒已停止' },
  { id: 'safety', label: '模拟安全提示', hint: '重复、相互作用与特殊人群' },
  { id: 'load-error', label: '读取失败', hint: '区别于无处方' },
  { id: 'empty', label: '无当前用药', hint: '明确空状态' },
  { id: 'message-failed', label: '消息失败', hint: '计划保留、有限重试' }
];
