<script setup>
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import { TimePicker } from 'vant';
import 'vant/es/time-picker/style';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Bell,
  BellOff,
  BookOpen,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  FileClock,
  FileSearch,
  HeartPulse,
  Home,
  Info,
  ListChecks,
  LoaderCircle,
  MessageSquareWarning,
  MoreHorizontal,
  Pause,
  Pencil,
  Pill,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  Siren,
  SlidersHorizontal,
  Stethoscope,
  Trash2,
  UserRound,
  UserRoundCheck,
  UsersRound,
  X,
  XCircle
} from '@lucide/vue';
import { medicationApiAdapter, scenarioCatalog } from './services/medicationApiAdapter';
import heroMascotUrl from './assets/jiu-xiao-wei-hero.webp';
import brandLogoUrl from './assets/health-jiujiang-logo-horizontal.webp';
import feedbackHelpIconUrl from './assets/feedback-help-icon-v2.webp';

const APP_TIMEZONE = 'Asia/Shanghai';

function appDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: APP_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

const todayDisplayParts = new Intl.DateTimeFormat('zh-CN', {
  timeZone: APP_TIMEZONE,
  month: 'numeric',
  day: 'numeric',
  weekday: 'short'
}).formatToParts(new Date());
const todayDisplayValues = Object.fromEntries(todayDisplayParts.map((part) => [part.type, part.value]));
const todayDisplay = `${todayDisplayValues.month}月${todayDisplayValues.day}日 ${todayDisplayValues.weekday}`;

const nav = ref('today');
const page = ref('root');
const phoneShell = ref(null);
const currentPersonId = ref('self');
const people = ref([]);
const medications = ref([]);
const records = ref({ days: 7, planned: 0, recorded: 0, rows: [] });
const todayTasks = ref([]);
const recordRange = ref(7);
const medicationTab = ref('current');
const selectedMedication = ref(null);
const selectedManual = ref(null);
const loading = ref(true);
const loadError = ref('');
const scenario = ref('normal');
const showPersonSheet = ref(false);
const showScenarioSheet = ref(false);
const showActionSheet = ref(false);
const showSnoozeSheet = ref(false);
const showPauseSheet = ref(false);
const showFeedbackSheet = ref(false);
const showManualGuideSheet = ref(false);
const toast = ref('');
const feedbackTarget = ref(null);
const currentTask = ref(null);
const reminderForm = reactive({ times: [], start: '', end: '', highRiskConfirmed: false });
const pauseForm = reactive({ start: '今天 14:00', end: '明天 08:00' });
const personalPlans = ref([]);
const personalDoseUnits = ['片', '粒', '毫克（mg）', '毫升（ml）', '滴', '包', '单位（U）', '克（g）'];
const personalScheduleDefaults = {
  1: ['08:00'],
  2: ['08:00', '20:00'],
  3: ['08:00', '12:00', '17:00'],
  4: ['08:00', '12:00', '17:00', '21:00']
};
const personalPlanForm = reactive({
  id: '',
  drugName: '',
  doseAmount: '1',
  doseUnit: '片',
  frequency: 3,
  doseMode: 'same',
  schedules: personalScheduleDefaults[3].map((time) => ({ time, doseAmount: '1', doseUnit: '片' })),
  start: appDate(),
  end: appDate(7),
  instructions: '',
  sourceConfirmed: false
});
const editingPersonalTimeIndex = ref(-1);
const editingReminderTimeIndex = ref(-1);
const sharedTimePickerValue = ref(['08', '00']);
const manualQuery = ref('');
const manualSearched = ref(false);
const manualResults = ref([]);
const manualTotal = ref(0);
const manualPage = ref(1);
const manualLoading = ref(false);
const manualError = ref('');
const manualFailureType = ref('');
const messageRetrying = ref(false);

const currentPerson = computed(() => people.value.find((person) => person.id === currentPersonId.value) || people.value[0]);
const isFamily = computed(() => currentPersonId.value !== 'self');
const actorDisplayName = computed(() => people.value.find((person) => person.id === 'self')?.name || '演示用户');
const activeMedications = computed(() => medications.value.filter((item) => ['active', 'missing', 'as-needed', 'changed'].includes(item.status)));
const endedMedications = computed(() => medications.value.filter((item) => ['withdrawn', 'stopped'].includes(item.status)));
const currentScenario = computed(() => scenarioCatalog.find((item) => item.id === scenario.value));
const recordRate = computed(() => records.value.planned ? Math.round(records.value.recorded / records.value.planned * 100) : 0);
const currentPersonalPlans = computed(() => personalPlans.value.filter((plan) => plan.personId === currentPersonId.value));
const latestSourceUpdate = computed(() => medications.value
  .map((item) => item.updatedAt)
  .filter(Boolean)
  .sort()
  .at(-1) || '更新时间未提供');

const todayItems = computed(() => todayTasks.value);

const primaryTodayTask = computed(() => {
  const items = todayItems.value;
  return items.find((item) => item.state === 'due')
    || items.find((item) => ['upcoming', 'snoozed'].includes(item.state))
    || items[0]
    || null;
});

const supportingTodayItems = computed(() => {
  if (!primaryTodayTask.value) return [];
  return todayItems.value.filter((item) => item.key !== primaryTodayTask.value.key);
});

const todaySummary = computed(() => {
  const items = todayItems.value;
  const handled = items.filter((item) => ['done', 'done-by-family', 'skipped'].includes(item.state)).length;
  const due = items.filter((item) => item.state === 'due').length;
  return { total: items.length, handled, due, remaining: Math.max(items.length - handled, 0) };
});

const pageTitle = computed(() => {
  if (page.value === 'detail') return '药品详情';
  if (page.value === 'reminder') return '确认提醒计划';
  if (page.value === 'manual-detail') return '说明书详情';
  if (page.value === 'personal-plan') return personalPlanForm.id ? '编辑服药提醒' : '添加服药提醒';
  return '';
});

async function hydrate(personId = currentPersonId.value) {
  loading.value = true;
  loadError.value = '';
  try {
    const [nextMedications, nextRecords, nextPersonalPlans, nextTodayTasks] = await Promise.all([
      medicationApiAdapter.getMedications(personId),
      medicationApiAdapter.getRecords(personId, recordRange.value),
      medicationApiAdapter.getPersonalReminders(personId),
      medicationApiAdapter.getToday(personId)
    ]);
    medications.value = nextMedications;
    records.value = nextRecords;
    personalPlans.value = nextPersonalPlans;
    todayTasks.value = nextTodayTasks;
    return true;
  } catch (error) {
    medications.value = [];
    records.value = { days: recordRange.value, planned: 0, recorded: 0, rows: [] };
    personalPlans.value = [];
    todayTasks.value = [];
    if (personId !== 'self' && ['family-authorization-invalid', 'family-scope-denied'].includes(error.code)) {
      scenario.value = 'auth-expired';
      loadError.value = '';
    } else {
      loadError.value = error.code === 'request-timeout'
        ? '读取请求已超时，请检查网络后重新读取。'
        : (error.message || '暂时无法读取用药信息，请稍后重试。');
    }
    return false;
  } finally {
    loading.value = false;
  }
}

onMounted(async () => {
  try {
    people.value = await medicationApiAdapter.getServicePeople();
    await hydrate();
  } catch (error) {
    loadError.value = error.code === 'request-timeout'
      ? '身份与服务对象读取超时，请检查网络后重试。'
      : (error.message || '暂时无法读取身份与服务对象。');
    loading.value = false;
  }
});

async function retryHydrate() {
  scenario.value = 'normal';
  if (!people.value.length) {
    try { people.value = await medicationApiAdapter.getServicePeople(); }
    catch (error) {
      loadError.value = error.code === 'request-timeout' ? '身份读取超时，请稍后重试。' : (error.message || '身份读取失败。');
      return;
    }
  }
  if (currentPersonId.value === 'father') currentPersonId.value = 'self';
  await hydrate(currentPersonId.value);
}

async function switchPerson(person) {
  showPersonSheet.value = false;
  if (person.permission === 'expired') {
    currentPersonId.value = person.id;
    scenario.value = 'auth-expired';
    nav.value = 'today';
    page.value = 'root';
    return;
  }
  if (person.id !== 'self') {
    let result;
    try { result = await medicationApiAdapter.verifyFamilyAccess(person.id); }
    catch (error) {
      loadError.value = error.code === 'request-timeout' ? '授权校验超时，请稍后重试。' : (error.message || '授权校验失败。');
      return;
    }
    if (!result?.ok) {
      scenario.value = 'auth-expired';
      return;
    }
    showToast('模拟认证通过，已取得授权范围');
  }
  currentPersonId.value = person.id;
  scenario.value = person.id === 'self' ? 'normal' : 'family';
  nav.value = 'today';
  page.value = 'root';
  await hydrate(person.id);
}

async function chooseScenario(id) {
  scenario.value = id;
  showScenarioSheet.value = false;
  page.value = 'root';
  nav.value = 'today';
  if (id === 'family') {
    const person = people.value.find((item) => item.id === 'mother');
    await switchPerson(person);
    scenario.value = 'family';
    return;
  }
  if (id === 'auth-expired') {
    currentPersonId.value = 'father';
    return;
  }
  currentPersonId.value = 'self';
  await hydrate('self');
  if (id === 'pending-reminder') {
    const pendingMedication = medications.value.find((item) => item.id === 'med-amoxicillin');
    if (pendingMedication) pendingMedication.reminder.enabled = false;
  }
  if (id === 'data-missing') openMedicationById('med-missing');
  if (id === 'withdrawn') openMedicationById('med-withdrawn');
}

function goRoot(targetNav = nav.value) {
  page.value = 'root';
  nav.value = targetNav;
  selectedMedication.value = null;
  selectedManual.value = null;
  showManualGuideSheet.value = false;
  scrollAppToTop();
}

function setNav(target) {
  page.value = 'root';
  nav.value = target;
  selectedMedication.value = null;
  scrollAppToTop();
}

function scrollAppToTop() {
  nextTick(() => {
    if (phoneShell.value) phoneShell.value.scrollTo({ top: 0, behavior: 'smooth' });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

async function openMedication(medication) {
  selectedMedication.value = medication;
  selectedManual.value = null;
  if (medication.manualId) {
    try {
      selectedManual.value = await medicationApiAdapter.getManual(medication.manualId);
    } catch {
      showToast('医院用药详情已保留；说明书上游暂时不可用，未生成替代内容');
    }
  }
  page.value = 'detail';
  scrollAppToTop();
}

function openMedicationById(id) {
  const item = medications.value.find((medication) => medication.id === id);
  if (item) openMedication(item);
}

function prepareReminder(medication) {
  if (medication.completeness.startsWith('missing') || ['withdrawn', 'stopped', 'as-needed', 'changed'].includes(medication.status)) return;
  selectedMedication.value = medication;
  reminderForm.times = [...(medication.reminder.times || [])];
  reminderForm.start = medication.reminder.start || appDate();
  reminderForm.end = medication.reminder.end || appDate(7);
  reminderForm.highRiskConfirmed = false;
  page.value = 'reminder';
  scrollAppToTop();
}

function resetPersonalPlanForm() {
  personalPlanForm.id = '';
  personalPlanForm.drugName = '';
  personalPlanForm.doseAmount = '1';
  personalPlanForm.doseUnit = '片';
  personalPlanForm.frequency = 3;
  personalPlanForm.doseMode = 'same';
  personalPlanForm.schedules = personalScheduleDefaults[3].map((time) => ({ time, doseAmount: '1', doseUnit: '片' }));
  personalPlanForm.start = appDate();
  personalPlanForm.end = appDate(7);
  personalPlanForm.instructions = '';
  personalPlanForm.sourceConfirmed = false;
  editingPersonalTimeIndex.value = -1;
}

function openPersonalPlan(plan = null) {
  if (isFamily.value && !currentPerson.value?.permissions?.includes('manage-reminders')) {
    showToast('当前家属没有管理提醒权限');
    return;
  }
  if (!plan) {
    resetPersonalPlanForm();
  } else {
    const legacyAmount = plan.doseAmount || plan.doseText?.match(/[\d.]+/)?.[0] || '1';
    const legacyUnit = plan.doseUnit || personalDoseUnits.find((unit) => plan.doseText?.includes(unit.split('（')[0])) || '片';
    const planTimes = plan.times?.length ? plan.times : personalScheduleDefaults[3];
    personalPlanForm.id = plan.id;
    personalPlanForm.drugName = plan.drugName;
    personalPlanForm.doseAmount = legacyAmount;
    personalPlanForm.doseUnit = legacyUnit;
    personalPlanForm.frequency = Math.min(Math.max(plan.frequency || planTimes.length, 1), 4);
    personalPlanForm.doseMode = plan.doseMode || 'same';
    personalPlanForm.schedules = (plan.schedules || planTimes.map((time) => ({ time, doseAmount: legacyAmount, doseUnit: legacyUnit })))
      .map((schedule) => ({ ...schedule, doseUnit: legacyUnit }));
    personalPlanForm.start = plan.start;
    personalPlanForm.end = plan.end;
    personalPlanForm.instructions = plan.instructions || plan.notes || '';
    personalPlanForm.sourceConfirmed = true;
  }
  page.value = 'personal-plan';
  scrollAppToTop();
}

function setPersonalFrequency(frequency) {
  const nextFrequency = Math.min(Math.max(Number(frequency), 1), 4);
  const previousSchedules = personalPlanForm.schedules;
  personalPlanForm.frequency = nextFrequency;
  personalPlanForm.schedules = personalScheduleDefaults[nextFrequency].map((time, index) => ({
    time,
    doseAmount: previousSchedules[index]?.doseAmount || personalPlanForm.doseAmount,
    doseUnit: personalPlanForm.doseUnit
  }));
}

function setPersonalDoseMode(mode) {
  personalPlanForm.doseMode = mode;
  if (mode === 'different') {
    personalPlanForm.schedules = personalPlanForm.schedules.map((schedule) => ({
      ...schedule,
      doseAmount: schedule.doseAmount || personalPlanForm.doseAmount,
      doseUnit: personalPlanForm.doseUnit
    }));
  }
}

function openPersonalTimePicker(index) {
  editingPersonalTimeIndex.value = index;
  editingReminderTimeIndex.value = -1;
  sharedTimePickerValue.value = normalizeHalfHour(personalPlanForm.schedules[index]?.time || '08:00');
}

function openReminderTimePicker(index) {
  editingReminderTimeIndex.value = index;
  editingPersonalTimeIndex.value = -1;
  sharedTimePickerValue.value = normalizeHalfHour(reminderForm.times[index] || '08:00');
}

function normalizeHalfHour(currentTime) {
  const [hourText, minuteText] = currentTime.split(':');
  let hour = Number(hourText) || 0;
  const minute = Number(minuteText) || 0;
  if (minute >= 45) hour = (hour + 1) % 24;
  return [String(hour).padStart(2, '0'), minute >= 15 && minute < 45 ? '30' : '00'];
}

function closePersonalTimePicker() {
  editingPersonalTimeIndex.value = -1;
  editingReminderTimeIndex.value = -1;
}

function halfHourTimeFilter(type, options) {
  if (type === 'minute') return options.filter((option) => Number(option.value) % 30 === 0);
  return options;
}

function applyPersonalTime() {
  const selectedTime = sharedTimePickerValue.value.join(':');
  const isPersonal = editingPersonalTimeIndex.value >= 0;
  const index = isPersonal ? editingPersonalTimeIndex.value : editingReminderTimeIndex.value;
  if (index < 0) return;
  const duplicate = isPersonal
    ? personalPlanForm.schedules.some((schedule, scheduleIndex) => scheduleIndex !== index && schedule.time === selectedTime)
    : reminderForm.times.some((time, timeIndex) => timeIndex !== index && time === selectedTime);
  if (duplicate) {
    showToast('用药时间不能重复');
    return;
  }
  if (isPersonal) personalPlanForm.schedules[index].time = selectedTime;
  else reminderForm.times[index] = selectedTime;
  closePersonalTimePicker();
}

async function savePersonalPlan() {
  const drugName = personalPlanForm.drugName.trim();
  const doseAmount = String(personalPlanForm.doseAmount ?? '').trim();
  const doseValue = Number(doseAmount);
  const baseDoseValid = doseAmount && Number.isFinite(doseValue) && doseValue > 0 && personalPlanForm.doseUnit;
  const schedulesValid = personalPlanForm.schedules.length === personalPlanForm.frequency
    && personalPlanForm.schedules.every((schedule) => schedule.time
      && (personalPlanForm.doseMode === 'same'
        || (String(schedule.doseAmount ?? '').trim() && Number(schedule.doseAmount) > 0)));
  if (!drugName || !baseDoseValid || !schedulesValid || !personalPlanForm.start || !personalPlanForm.end) {
    showToast('请完整填写药品名称、每次用量、提醒时间和起止日期');
    return;
  }
  if (personalPlanForm.end < personalPlanForm.start) {
    showToast('结束日期不能早于开始日期');
    return;
  }
  if (!personalPlanForm.sourceConfirmed) {
    showToast('请确认填写内容的来源');
    return;
  }

  const operator = isFamily.value ? `由家属${actorDisplayName.value}创建` : '本人创建';
  const schedules = personalPlanForm.schedules.map((schedule) => ({
    time: schedule.time,
    doseAmount: personalPlanForm.doseMode === 'same' ? doseAmount : String(schedule.doseAmount ?? '').trim(),
    doseUnit: personalPlanForm.doseUnit
  })).sort((a, b) => a.time.localeCompare(b.time));
  const payload = {
    id: personalPlanForm.id || `plan-${Date.now()}`,
    personId: currentPersonId.value,
    personName: currentPerson.value?.name || '',
    drugName,
    doseAmount,
    doseUnit: personalPlanForm.doseUnit,
    doseText: personalPlanForm.doseMode === 'same' ? `每次 ${doseAmount} ${personalPlanForm.doseUnit}` : '各次剂量不同',
    frequency: personalPlanForm.frequency,
    doseMode: personalPlanForm.doseMode,
    schedules,
    times: schedules.map((schedule) => schedule.time),
    start: personalPlanForm.start,
    end: personalPlanForm.end,
    instructions: personalPlanForm.instructions.trim(),
    notes: personalPlanForm.instructions.trim(),
    status: 'active',
    sourceType: 'user-statement',
    sourceLabel: '用户自述',
    sourceConfirmed: true,
    createdBy: operator,
    updatedBy: operator,
    version: personalPlans.value.find((plan) => plan.id === personalPlanForm.id)?.version
  };
  const wasEditing = Boolean(personalPlanForm.id);
  try {
    if (wasEditing) {
      await medicationApiAdapter.updatePersonalReminder(currentPersonId.value, personalPlanForm.id, payload);
    } else {
      await medicationApiAdapter.createPersonalReminder(currentPersonId.value, payload);
    }
    await hydrate();
  } catch (error) {
    showToast(error.message || '个人提醒保存失败');
    return;
  }
  resetPersonalPlanForm();
  goRoot('medications');
  showToast(wasEditing ? '个人提醒已更新，仍标注为用户自述' : '个人提醒已添加，已进入今日安排');
}

async function togglePersonalPlan(plan) {
  const status = plan.status === 'active' ? 'paused' : 'active';
  try {
    await medicationApiAdapter.setPersonalReminderStatus(currentPersonId.value, plan.id, status, plan.version);
    await hydrate();
    showToast(status === 'active' ? '个人提醒已恢复' : '个人提醒已暂停，不等同于医生停药');
  } catch (error) {
    showToast(error.message || '个人提醒状态更新失败');
  }
}

async function deletePersonalPlan(plan) {
  try {
    await medicationApiAdapter.deletePersonalReminder(currentPersonId.value, plan.id, plan.version);
    await hydrate();
    showToast('个人提醒已删除；医院处方未受影响');
  } catch (error) {
    showToast(error.message || '个人提醒删除失败');
  }
}

async function confirmReminder() {
  if (!reminderForm.times.length || !reminderForm.start || !reminderForm.end) {
    showToast('请先确认提醒时间和起止日期');
    return;
  }
  if (selectedMedication.value.completeness === 'complete-high-risk' && !reminderForm.highRiskConfirmed) {
    showToast('请确认将严格按医生明确剂量执行');
    return;
  }
  let result;
  try {
    result = await medicationApiAdapter.saveReminder(currentPersonId.value, selectedMedication.value.id, {
      times: reminderForm.times,
      start: reminderForm.start,
      end: reminderForm.end,
      highRiskConfirmed: reminderForm.highRiskConfirmed,
      version: selectedMedication.value.reminder.version || undefined
    });
  } catch (error) {
    showToast(error.message || '提醒计划保存失败，请刷新后重试');
    return;
  }
  if (!result.ok) {
    showToast('当前药品不能自动生成提醒');
    return;
  }
  await hydrate();
  showToast('提醒计划已启用，模拟消息已进入队列');
  page.value = 'detail';
  selectedMedication.value = medications.value.find((item) => item.id === selectedMedication.value.id);
}

function addReminderTime() {
  if (reminderForm.times.length >= 4) return;
  const lastTime = reminderForm.times.at(-1) || '08:00';
  const [hourText, minuteText] = normalizeHalfHour(lastTime);
  let totalMinutes = (Number(hourText) * 60 + Number(minuteText) + 30) % (24 * 60);
  let candidate = `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
  while (reminderForm.times.includes(candidate)) {
    totalMinutes = (totalMinutes + 30) % (24 * 60);
    candidate = `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
  }
  reminderForm.times.push(candidate);
}

function removeReminderTime(index) {
  reminderForm.times.splice(index, 1);
}

function openTask(task) {
  if (['done', 'done-by-family', 'skipped'].includes(task.state)) {
    if (task.personal) {
      const plan = personalPlans.value.find((item) => item.id === task.planId);
      if (plan) openPersonalPlan(plan);
      return;
    }
    openMedication(task.medication);
    return;
  }
  currentTask.value = task;
  showActionSheet.value = true;
}

async function recordAction(action, delayMinutes = null) {
  if (!currentTask.value) return;
  try {
    await medicationApiAdapter.recordReminderAction({
      personId: currentPersonId.value,
      instanceId: currentTask.value.instanceId,
      action,
      delayMinutes,
      pauseUntil: action === 'paused' ? new Date(Date.now() + 18 * 60 * 60 * 1000).toISOString() : undefined
    });
    await hydrate();
  } catch (error) {
    showToast(error.message || '提醒操作保存失败');
    return;
  }
  showActionSheet.value = false;
  showSnoozeSheet.value = false;
  showPauseSheet.value = false;
  const messages = {
    taken: isFamily.value ? '已代为记录，并标注实际操作者' : '已记录；这仅代表您的操作记录',
    skipped: '已记录为跳过，系统不会评价是否应该跳过',
    snoozed: `已设置 ${delayMinutes < 60 ? `${delayMinutes} 分钟` : `${delayMinutes / 60} 小时`}后提醒`,
    paused: `提醒已暂停至${pauseForm.end}，不等同于医生停药`
  };
  showToast(messages[action]);
}

function openSnooze() {
  showActionSheet.value = false;
  showSnoozeSheet.value = true;
}

function openPause() {
  showActionSheet.value = false;
  showPauseSheet.value = true;
}

function snoozeDisabled(minutes) {
  const task = currentTask.value;
  if (!task) return false;
  const [hour, minute] = task.time.split(':').map(Number);
  const currentMinutes = hour * 60 + minute;
  const next = todayTasks.value
    .filter((item) => item.planId === task.planId && item.key !== task.key)
    .map((item) => ({ item, minutes: Number(item.time.slice(0, 2)) * 60 + Number(item.time.slice(3, 5)) }))
    .filter((entry) => entry.minutes > currentMinutes && !['paused', 'cancelled'].includes(entry.item.state))
    .sort((a, b) => a.minutes - b.minutes)[0];
  return next ? currentMinutes + minutes >= next.minutes - 30 : false;
}

async function loadRecords(days) {
  recordRange.value = days;
  records.value = await medicationApiAdapter.getRecords(currentPersonId.value, days);
}

async function searchManuals() {
  manualResults.value = [];
  manualTotal.value = 0;
  manualPage.value = 1;
  await runManualSearch(1, false);
}

async function runManualSearch(pageNumber, append) {
  manualSearched.value = true;
  const normalized = manualQuery.value.trim();
  if (!normalized) {
    manualResults.value = [];
    manualError.value = '请输入药品名称或批准文号。';
    manualFailureType.value = 'validation';
    return;
  }
  manualLoading.value = true;
  manualError.value = '';
  manualFailureType.value = '';
  try {
    const result = await medicationApiAdapter.searchManuals(normalized, pageNumber);
    manualResults.value = append ? [...manualResults.value, ...result.items] : result.items;
    manualTotal.value = result.total;
    manualPage.value = result.page;
  } catch (error) {
    manualResults.value = [];
    manualFailureType.value = error.status >= 500 || ['request-timeout', 'network-unavailable', 'upstream-timeout', 'upstream-unavailable'].includes(error.code)
      ? 'upstream'
      : 'validation';
    manualError.value = manualFailureType.value === 'upstream'
      ? '第三方说明书服务暂时不可用，请稍后重试。页面不会生成或拼接替代内容。'
      : (error.message || '请调整查询条件后重试。');
  } finally {
    manualLoading.value = false;
  }
}

async function loadMoreManuals() {
  if (manualLoading.value || manualResults.value.length >= manualTotal.value) return;
  await runManualSearch(manualPage.value + 1, true);
}

function chooseManualExample(name) {
  manualQuery.value = name;
  searchManuals();
}

async function openManual(id) {
  try {
    selectedManual.value = await medicationApiAdapter.getManual(id);
  } catch (error) {
    showToast(error.message || '结构化药品信息服务暂时不可用');
    return;
  }
  if (!selectedManual.value) {
    showToast('未找到对应的结构化药品信息');
    return;
  }
  page.value = 'manual-detail';
  scrollAppToTop();
}

function openManualGuide() {
  if (!selectedManual.value) {
    showToast('官方来源暂无附件或演示数据未收录');
    return;
  }
  showManualGuideSheet.value = true;
}

function openOfficialPdf() {
  if (!selectedManual.value?.pdfAvailable || !selectedManual.value?.pdfHref) {
    showToast('完整官方 PDF 暂未接入');
    return;
  }
  window.open(selectedManual.value.pdfHref, '_blank', 'noopener,noreferrer');
}

function openFeedback(issueType = 'data-or-page', recordRef = 'none') {
  feedbackTarget.value = medicationApiAdapter.getFeedbackTarget({ issueType, recordRef });
  showFeedbackSheet.value = true;
}

async function retryMessage() {
  messageRetrying.value = true;
  try {
    const messages = await medicationApiAdapter.getMessages(currentPersonId.value);
    const retryable = messages.find((message) => ['failed', 'retry-scheduled'].includes(message.state)
      && message.attemptCount < message.maxAttempts);
    if (!retryable) {
      showToast('模拟消息已达到重试上限，小程序内提醒仍保留');
      return;
    }
    const result = await medicationApiAdapter.retryMessage(currentPersonId.value, retryable.id);
    if (!result.retryAccepted) {
      showToast('模拟消息已达到重试上限，小程序内提醒仍保留');
      return;
    }
    messageRetrying.value = false;
    scenario.value = 'normal';
    showToast('模拟消息已重新进入发送队列');
  } catch (error) {
    showToast(error.message || '模拟消息重试失败');
  } finally {
    messageRetrying.value = false;
  }
}

function showToast(message) {
  toast.value = message;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toast.value = ''; }, 3200);
}

function statusTone(status) {
  if (status === 'active') return 'success';
  if (status === 'missing' || status === 'as-needed' || status === 'changed') return 'warning';
  return 'muted';
}

function taskStateLabel(state) {
  return {
    due: '待处理',
    upcoming: '稍后',
    done: '已记录',
    'done-by-family': '家属代记',
    skipped: '已跳过',
    snoozed: '已稍后提醒'
  }[state];
}

function taskStateClass(state) {
  return ['done', 'done-by-family'].includes(state) ? 'success' : state === 'due' ? 'danger' : state === 'snoozed' ? 'warning' : 'muted';
}
</script>

<template>
  <div class="prototype-stage">
    <div ref="phoneShell" class="phone-shell">
      <div class="demo-ribbon">
        <span><span class="demo-dot"></span> 页面交互原型 · 全部为虚构数据</span>
        <button type="button" class="scenario-trigger" @click="showScenarioSheet = true">
          <SlidersHorizontal :size="15" /> 验收场景
        </button>
      </div>

      <header v-if="page !== 'root'" class="sub-header">
        <button type="button" class="icon-button" aria-label="返回" @click="page === 'reminder' ? (page = 'detail') : goRoot(page === 'manual-detail' ? 'manual' : 'medications')">
          <ArrowLeft :size="23" />
        </button>
        <h1>{{ pageTitle }}</h1>
        <button type="button" class="icon-button" aria-label="帮助" @click="openFeedback('page-help', selectedMedication?.id)">
          <CircleHelp :size="21" />
        </button>
      </header>

      <main class="app-main" :class="{ 'has-bottom-nav': page === 'root' }">
        <template v-if="page === 'root'">
          <section v-if="nav === 'today'" class="screen today-screen">
            <section class="home-hero" aria-labelledby="home-title">
              <div class="home-hero-copy">
                <img class="home-brand-logo" :src="brandLogoUrl" alt="健康九江" />
                <h1 id="home-title">用药助手</h1>
                <p>科学用药 · 安全守护</p>
              </div>
              <img class="home-hero-mascot" :src="heroMascotUrl" alt="健康九江吉祥物九小卫" />
            </section>

            <section class="care-person-card home-person-card">
              <button type="button" class="care-person-main" @click="showPersonSheet = true">
                <span class="avatar">{{ currentPerson?.initials || '陈' }}</span>
                <span class="person-copy">
                  <strong>{{ currentPerson?.name || '虚构演示用户' }} <span>{{ currentPerson?.relation }}</span></strong>
                  <span class="person-label">服务对象</span>
                </span>
                <span class="care-switch-action">切换</span>
              </button>
              <button v-if="scenario !== 'auth-expired'" type="button" class="care-auth-row" @click="showToast('授权范围由健康九江亲情账号统一管理')">
                <ShieldCheck :size="18" />
                <span>已授权家庭成员协助管理用药信息</span>
                <strong>隐私与授权</strong>
                <ChevronRight :size="18" />
              </button>
            </section>

            <section v-if="scenario === 'auth-expired'" class="state-page authorization-state">
              <div class="state-icon danger"><ShieldAlert :size="34" /></div>
              <p class="state-kicker">访问已停止</p>
              <h2>家属授权已失效</h2>
              <p>上游亲情关系已解除，处方和用药记录不再展示。</p>
              <div class="security-results">
                <span><Check :size="17" /> 已停止发往该家属的提醒消息</span>
                <span><Check :size="17" /> 已清除终端敏感缓存</span>
                <span><Check :size="17" /> 原提醒已停止并归档</span>
              </div>
              <button class="primary-button" type="button" @click="switchPerson(people.find((item) => item.id === 'self'))">返回查看本人</button>
              <button class="text-button" type="button" @click="openFeedback('authorization', 'family-access')">授权结果有问题</button>
            </section>

            <section v-else-if="loadError || scenario === 'load-error'" class="state-page compact-state">
              <div class="state-icon warning"><RefreshCw :size="31" /></div>
              <p class="state-kicker">读取失败，不代表没有处方</p>
              <h2>{{ loadError.includes('超时') ? '读取用药信息超时' : '暂时无法读取用药信息' }}</h2>
              <p>{{ loadError || '请检查网络后重试。页面不会把接口失败显示成“暂无用药”。' }}</p>
              <button class="primary-button" type="button" @click="retryHydrate">重新读取</button>
              <button class="text-button" type="button" @click="openFeedback('data-error', 'sync-failed')">反馈数据问题</button>
            </section>

            <section v-else-if="scenario === 'empty'" class="state-page compact-state">
              <div class="state-icon neutral"><Pill :size="31" /></div>
              <p class="state-kicker">已完成数据读取</p>
              <h2>暂无符合条件的当前用药</h2>
              <p>已撤方、已停药、未取药和无法确认仍在使用的历史处方不会显示在这里。</p>
              <button class="secondary-button" type="button" @click="setNav('medications')">查看近期处方记录</button>
            </section>

            <template v-else>
              <section class="care-daily-summary">
                <div class="care-date-row">
                  <h2>今日概览 <small>{{ todayDisplay }}</small></h2>
                  <button type="button" @click="setNav('records')"><CalendarDays :size="18" /> 查看记录</button>
                </div>

                <div v-if="loading" class="care-hero-skeleton" aria-label="正在加载今日用药">
                  <span></span><i></i><i></i><i></i>
                </div>

                <div v-else-if="primaryTodayTask" class="care-summary-grid">
                  <article class="next-medication-card">
                    <p><Clock3 :size="18" /> {{ todaySummary.remaining ? '下一次用药' : '今日计划已处理' }}</p>
                    <strong class="next-time">{{ primaryTodayTask.time }}</strong>
                    <h2>{{ primaryTodayTask.medication.name }}</h2>
                    <span>{{ primaryTodayTask.detail.replace('·', ' ·') }}</span>
                    <em v-if="primaryTodayTask.state === 'snoozed'" class="care-hero-state">已设置稍后提醒</em>
                    <button type="button" @click="openTask(primaryTodayTask)">
                      {{ primaryTodayTask.state === 'snoozed' ? '调整处理' : ['done', 'done-by-family', 'skipped'].includes(primaryTodayTask.state) ? '查看记录' : '现在处理' }}
                      <ChevronRight :size="20" />
                    </button>
                  </article>

                  <aside class="care-status-card">
                    <span>今日用药情况</span>
                    <div class="care-status-total"><strong>{{ todaySummary.handled }}</strong><small>/{{ todaySummary.total || 1 }}</small></div>
                    <p>有记录 / 待处理</p>
                    <div class="care-status-lines">
                      <span><CheckCircle2 :size="18" />有记录 <strong>{{ todaySummary.handled }} 次</strong></span>
                      <span><Clock3 :size="18" />待处理 <strong>{{ todaySummary.remaining }} 次</strong></span>
                    </div>
                  </aside>
                </div>
              </section>

              <div class="care-section-title"><h2>今日安排</h2></div>
              <section class="care-schedule-list">
                <button v-if="scenario === 'safety' || medications.some((item) => item.safety === 'duplicate')" type="button" class="care-schedule-row safety" @click="scenario = 'safety'">
                  <span class="care-row-icon"><ShieldAlert :size="24" /></span>
                  <span><strong>模拟安全场景</strong><small>发现可能重复用药记录，请先核对</small></span>
                  <em>去查看</em><ChevronRight :size="18" />
                </button>

                <button v-if="scenario !== 'multi-schedule' && medications.some((item) => item.id === 'med-amoxicillin' && !item.reminder.enabled)" type="button" class="care-schedule-row" @click="prepareReminder(medications.find((item) => item.id === 'med-amoxicillin'))">
                  <span class="care-row-icon"><Bell :size="24" /></span>
                  <span><strong>1 个提醒计划待确认</strong><small>每日三次 · 时间需由您确认后才会启用</small></span>
                  <em>去确认</em><ChevronRight :size="18" />
                </button>

                <button v-for="task in supportingTodayItems" :key="task.key" type="button" class="care-schedule-row" @click="openTask(task)">
                  <span class="care-row-icon"><Clock3 :size="24" /></span>
                  <span><strong>{{ task.time }}　{{ task.medication.shortName }}</strong><small>{{ task.detail }}</small></span>
                  <span class="care-row-tags"><i v-if="task.personal">用户自述</i><span class="status-chip" :class="taskStateClass(task.state)">{{ taskStateLabel(task.state) }}</span></span><ChevronRight :size="18" />
                </button>

                <div v-if="scenario === 'message-failed'" class="care-schedule-row message-row">
                  <span class="care-row-icon danger"><MessageSquareWarning :size="23" /></span>
                  <span><strong>模拟微信消息发送失败</strong><small>小程序内提醒仍保留，未显示为已送达</small></span>
                  <button type="button" :disabled="messageRetrying" @click="retryMessage"><LoaderCircle v-if="messageRetrying" class="spin" :size="16" />{{ messageRetrying ? '重试中' : '重试' }}</button>
                </div>

                <button type="button" class="care-schedule-row data" @click="setNav('medications')">
                  <span class="care-row-icon"><FileClock :size="23" /></span>
                  <span><strong>医疗数据更新</strong><small>医院数据已更新于 {{ latestSourceUpdate }}</small></span>
                  <em>查看</em><ChevronRight :size="18" />
                </button>
              </section>

              <div class="care-data-note"><Info :size="16" /> 医疗数据来源于 {{ latestSourceUpdate }} · 非实时</div>

              <section v-if="scenario === 'safety'" class="safety-scenarios">
                <h3>模拟安全提示</h3>
                <p class="simulation-warning">以下内容不可用于真实医疗判断</p>
                <div class="safety-list">
                  <div><span class="safety-level high">高</span><p><strong>模拟过敏史冲突</strong><small>请停止在本页自行判断，并联系开方医生或药师核对。</small></p></div>
                  <div><span class="safety-level medium">中</span><p><strong>模拟药物相互作用</strong><small>保留两条医院事实，不自动改变处方。</small></p></div>
                  <div><span class="safety-level info">提示</span><p><strong>特殊人群场景</strong><small>儿童、老人、孕产妇应优先咨询专业人员。</small></p></div>
                </div>
                <div class="triage-actions">
                  <button type="button" class="emergency-card"><Siren :size="20" /><span><strong>呼吸困难等紧急表现</strong><small>立即拨打 120 或前往急诊</small></span></button>
                  <button type="button" class="professional-card"><Stethoscope :size="20" /><span><strong>剂量、补服、停药等问题</strong><small>咨询开方医生或药师</small></span></button>
                </div>
              </section>

              <button class="feedback-entry compact-feedback" type="button" @click="openFeedback('data-or-page')">
                <img class="feedback-entry-icon" :src="feedbackHelpIconUrl" alt="" aria-hidden="true" />
                <span><strong>遇到问题</strong><small>反馈处方、提醒或页面异常</small></span>
                <ChevronRight :size="18" />
              </button>
            </template>
          </section>

          <section v-else-if="nav === 'medications'" class="screen medication-screen">
            <div class="page-heading compact medication-heading">
              <div><p class="eyebrow">{{ currentPerson?.name }}</p><h1>我的用药</h1></div>
              <div class="medication-heading-actions">
                <button type="button" class="person-mini" @click="showPersonSheet = true"><UsersRound :size="18" />切换</button>
              </div>
            </div>
            <div class="fact-notice"><Info :size="18" /><p>这里展示医院医疗事实；平台整理结果不会覆盖原始医嘱。<br><span>数据更新于 2026-07-11 06:18 · 非实时</span></p></div>

            <section v-if="currentPersonalPlans.length" class="personal-plan-section">
              <div class="personal-plan-section-title">
                <div><span class="user-statement-tag">用户自述</span><h2>个人添加提醒</h2></div>
                <button type="button" class="section-add-plan" @click="openPersonalPlan()"><Plus :size="16" />继续添加</button>
              </div>
              <article v-for="plan in currentPersonalPlans" :key="plan.id" class="personal-plan-card" :class="{ paused: plan.status === 'paused' }">
                <button type="button" class="personal-plan-main" @click="openPersonalPlan(plan)">
                  <span class="personal-plan-icon"><BellOff v-if="plan.status === 'paused'" :size="22" /><Bell v-else :size="22" /></span>
                  <span><strong>{{ plan.drugName }}</strong><small>{{ plan.doseText }} · {{ plan.times.join('、') }}</small><small>{{ plan.createdBy }} · {{ plan.start }} 至 {{ plan.end }}</small></span>
                  <span class="status-chip" :class="plan.status === 'active' ? 'success' : 'muted'">{{ plan.status === 'active' ? '提醒中' : '已暂停' }}</span>
                  <ChevronRight :size="18" />
                </button>
                <div class="personal-plan-actions">
                  <button type="button" @click="openPersonalPlan(plan)"><Pencil :size="16" />编辑</button>
                  <button type="button" @click="togglePersonalPlan(plan)"><Play v-if="plan.status === 'paused'" :size="16" /><Pause v-else :size="16" />{{ plan.status === 'paused' ? '恢复' : '暂停' }}</button>
                  <button type="button" class="danger" @click="deletePersonalPlan(plan)"><Trash2 :size="16" />删除</button>
                </div>
              </article>
            </section>

            <button v-else type="button" class="personal-plan-empty" @click="openPersonalPlan()"><span><Plus :size="21" /></span><div><strong>添加个人服药提醒</strong><p>可手动填写全新药品，始终标注为用户自述</p></div><ChevronRight :size="18" /></button>

            <div class="segmented-control three">
              <button type="button" :class="{ active: medicationTab === 'current' }" @click="medicationTab = 'current'">当前用药</button>
              <button type="button" :class="{ active: medicationTab === 'prescriptions' }" @click="medicationTab = 'prescriptions'">近期处方</button>
              <button type="button" :class="{ active: medicationTab === 'ended' }" @click="medicationTab = 'ended'">已结束</button>
            </div>
            <div v-if="loading" class="skeleton-list"><div v-for="n in 3" :key="n" class="skeleton-card"><span></span><div><i></i><i></i></div></div></div>
            <div v-else class="medication-card-list">
              <template v-if="medicationTab === 'current'">
                <article v-for="medication in activeMedications" :key="medication.id" class="medication-card" @click="openMedication(medication)">
                  <div class="medicine-header"><span class="medicine-icon"><Pill :size="23" /></span><div><h2>{{ medication.shortName }}</h2><p>{{ medication.spec }} · {{ medication.category }}</p></div><ChevronRight :size="20" /></div>
                  <div class="medicine-order"><span>{{ medication.dose }}</span><i></i><span>{{ medication.frequency }}</span><i></i><span>{{ medication.route }}</span></div>
                  <div class="medicine-meta"><span class="status-chip" :class="statusTone(medication.status)">{{ medication.statusLabel }}</span><span>{{ medication.hospital }}</span></div>
                  <div v-if="medication.status === 'missing'" class="inline-warning"><AlertTriangle :size="17" /> 缺少每次用量和结束日期，不能自动生成提醒</div>
                  <div v-if="medication.status === 'as-needed'" class="inline-note"><BellOff :size="17" /> 按需使用药品不生成固定提醒</div>
                  <div v-if="medication.reminder.enabled" class="reminder-summary"><Bell :size="17" /> 已启用 · {{ medication.reminder.times.join('、') }}</div>
                </article>
              </template>
              <template v-else-if="medicationTab === 'prescriptions'">
                <article v-for="medication in medications" :key="medication.id" class="prescription-row" @click="openMedication(medication)">
                  <div class="prescription-date"><strong>{{ medication.prescriptionAt.slice(5, 10) }}</strong><span>{{ medication.prescriptionAt.slice(0, 4) }}</span></div>
                  <div><h2>{{ medication.shortName }}</h2><p>{{ medication.hospital }}</p><span class="status-chip" :class="statusTone(medication.status)">{{ medication.statusLabel }}</span></div><ChevronRight :size="20" />
                </article>
              </template>
              <template v-else>
                <article v-for="medication in endedMedications" :key="medication.id" class="medication-card ended" @click="openMedication(medication)">
                  <div class="medicine-header"><span class="medicine-icon muted"><Pill :size="23" /></span><div><h2>{{ medication.shortName }}</h2><p>{{ medication.spec }} · {{ medication.category }}</p></div><ChevronRight :size="20" /></div>
                  <div class="ended-reason"><XCircle :size="17" /><span><strong>{{ medication.statusLabel }}</strong> · 旧提醒已停止</span></div>
                  <p class="ended-date">状态更新时间：{{ medication.updatedAt }}</p>
                </article>
                <div v-if="!endedMedications.length" class="small-empty"><CheckCircle2 :size="28" /><p>暂无已结束记录</p></div>
              </template>
            </div>
          </section>

          <section v-else-if="nav === 'records'" class="screen records-screen">
            <div class="page-heading compact"><div><p class="eyebrow">用户操作记录</p><h1>用药记录</h1></div><button type="button" class="person-mini" @click="showPersonSheet = true"><UserRound :size="18" /> {{ currentPerson?.name }}</button></div>
            <div class="segmented-control range"><button type="button" :class="{ active: recordRange === 7 }" @click="loadRecords(7)">最近 7 天</button><button type="button" :class="{ active: recordRange === 30 }" @click="loadRecords(30)">最近 30 天</button></div>
            <section class="record-summary-card">
              <div class="record-rate"><strong>{{ recordRate }}<small>%</small></strong><span>按计划记录比例</span></div>
              <div class="record-counts"><div><strong>{{ records.recorded }}</strong><span>已有操作记录</span></div><div><strong>{{ records.planned }}</strong><span>计划提醒次数</span></div></div>
              <p><Info :size="16" /> 这不是医学意义上的依从性评分，也不能证明药物实际服下。</p>
            </section>
            <div class="record-legend"><span><i class="legend-dot done"></i>已有记录</span><span><i class="legend-dot missing"></i>未记录</span><span v-if="isFamily"><i class="legend-dot family"></i>家属代记</span></div>
            <div class="record-days">
              <article v-for="day in records.rows" :key="day.date" class="record-day">
                <div class="record-day-head"><div><strong>{{ day.date }}</strong><span>{{ day.weekday }}</span></div><span>{{ day.recorded }}/{{ day.planned }} 次有记录</span></div>
                <div v-if="day.items.length" class="record-items">
                  <div v-for="item in day.items" :key="`${item.time}-${item.name}`" class="record-item"><span class="record-time">{{ item.time }}</span><span class="record-mark" :class="{ missing: item.action === '未记录', family: item.operator.includes('家属') }"><Check v-if="item.action !== '未记录'" :size="14" /><X v-else :size="14" /></span><div><strong>{{ item.name }}</strong><span>{{ item.action }} · {{ item.operator }}</span></div></div>
                </div>
                <p v-else class="no-plan">当天没有固定提醒计划</p>
              </article>
            </div>
          </section>

          <section v-else class="screen manual-screen">
            <div class="page-heading compact"><div><p class="eyebrow">家中自备药</p><h1>说明书查询</h1></div><span class="source-seal"><ShieldCheck :size="18" /> 结构化信息</span></div>
            <div class="manual-intro"><BookOpen :size="25" /><div><strong>查询第三方结构化药品信息</strong><p>用于辅助核对和阅读，不替代包装内说明书、医生诊疗或药师指导。</p></div></div>
            <form class="search-box" @submit.prevent="searchManuals"><Search :size="20" /><input v-model="manualQuery" type="search" placeholder="输入药品名称，如阿莫西林胶囊" aria-label="按药品名称搜索说明书" /><button type="submit" :disabled="manualLoading">{{ manualLoading ? '查询中' : '查询' }}</button></form>
            <p class="classification-note">支持直接按药品名称模糊查询；结果较多时可继续加载下一页。</p>
            <div class="search-hints"><span>名称查询示例：</span><button type="button" @click="chooseManualExample('阿莫西林胶囊')">阿莫西林</button><button type="button" @click="chooseManualExample('苯磺酸氨氯地平片')">氨氯地平</button></div>
            <div class="manual-checklist"><h2>查询前请核对</h2><div><span><Check :size="16" /> 药品名称</span><span><Check :size="16" /> 规格</span><span><Check :size="16" /> 生产厂家</span><span><Check :size="16" /> 有效期</span></div></div>
            <div v-if="manualSearched && manualResults.length" class="manual-results"><p class="result-count">共 {{ manualTotal }} 条，当前显示 {{ manualResults.length }} 条；请逐项核对规格和厂家</p><button v-for="manual in manualResults" :key="manual.id" type="button" class="manual-result" @click="openManual(manual.id)"><span class="manual-file"><FileSearch :size="22" /></span><span><strong>{{ manual.name }}</strong><small>{{ manual.spec }} · {{ manual.manufacturer }}</small><small>{{ manual.approval }}</small></span><ChevronRight :size="19" /></button><button v-if="manualResults.length < manualTotal" type="button" class="load-more-manuals" :disabled="manualLoading" @click="loadMoreManuals">{{ manualLoading ? '加载中…' : '加载更多' }}</button></div>
            <div v-else-if="manualSearched && !manualLoading" class="state-page compact-state search-empty"><div class="state-icon neutral"><FileSearch :size="29" /></div><h2>{{ manualFailureType === 'upstream' ? '说明书服务暂时不可用' : manualError ? '查询条件需要调整' : '未找到对应药品信息' }}</h2><p>{{ manualError || '请核对药品名称和所选分类后重试。' }}</p><button type="button" class="text-button" @click="manualFailureType === 'upstream' ? searchManuals() : openFeedback('manual-missing', 'manual-search')">{{ manualFailureType === 'upstream' ? '重新查询' : '反馈未收录药品' }}</button></div>
            <div class="manual-safety"><AlertTriangle :size="20" /><p><strong>出现呼吸困难、严重过敏或意识异常</strong><br>请立即拨打 120 或前往急诊。儿童、老人、孕产妇及过敏人群请先咨询医生或药师。</p></div>
          </section>
        </template>

        <section v-else-if="page === 'personal-plan'" class="screen personal-plan-screen">
          <section class="user-statement-boundary">
            <span class="user-statement-tag">用户自述</span>
            <div><h2>{{ personalPlanForm.id ? '编辑个人服药提醒' : '手动添加个人服药提醒' }}</h2><p>这不是医院处方，平台不会判断药品是否适合您，也不会检查或解释剂量。</p></div>
          </section>

          <form class="personal-plan-form" @submit.prevent="savePersonalPlan">
            <section class="form-card personal-form-card">
              <div class="form-title"><UserRound :size="20" /><div><h3>服务对象</h3><p>家属添加需具备管理提醒权限</p></div></div>
              <button type="button" class="personal-person-field" @click="showPersonSheet = true"><span class="avatar small">{{ currentPerson?.initials }}</span><span><strong>{{ currentPerson?.name }}</strong><small>{{ currentPerson?.relation }} · {{ isFamily ? `由家属${actorDisplayName}创建` : '本人创建' }}</small></span><ChevronRight :size="18" /></button>
            </section>

            <section class="form-card personal-form-card">
              <div class="form-title"><Pill :size="20" /><div><h3>药品和用量</h3><p>请按医生、药师或所持说明书原文填写</p></div></div>
              <label class="field-group required"><span>药品名称</span><input v-model="personalPlanForm.drugName" type="text" maxlength="40" placeholder="请输入完整药品名称" /></label>
              <div class="field-group required">
                <span>{{ personalPlanForm.doseMode === 'same' ? '每次剂量' : '默认剂量' }}</span>
                <div class="dose-composer">
                  <label><span class="sr-only">剂量数值</span><input v-model="personalPlanForm.doseAmount" type="number" min="0.01" step="0.01" inputmode="decimal" placeholder="剂量" aria-label="剂量数值" /></label>
                  <label><span class="sr-only">剂量单位</span><select v-model="personalPlanForm.doseUnit" aria-label="剂量单位"><option v-for="unit in personalDoseUnits" :key="unit" :value="unit">{{ unit }}</option></select><ChevronDown :size="17" /></label>
                </div>
                <small v-if="personalPlanForm.doseMode === 'different'" class="field-hint">用于初始化各次剂量，您可以在时间卡片中分别修改。</small>
              </div>
              <label class="field-group"><span>医嘱（选填）</span><textarea v-model="personalPlanForm.instructions" maxlength="120" placeholder="例如：饭后使用；系统不会解释医嘱内容"></textarea></label>
              <p class="manual-entry-note"><Info :size="16" /> 一期仅支持手动填写，不提供拍照、扫码或 AI 识别。</p>
            </section>

            <section class="form-card personal-form-card">
              <div class="form-title"><Clock3 :size="20" /><div><h3>用药时间</h3><p>排程默认值仅为方便填写，请按实际医嘱核对</p></div></div>
              <div class="personal-schedule-settings">
                <label><span>每日次数</span><select :value="personalPlanForm.frequency" aria-label="每日提醒次数" @change="setPersonalFrequency($event.target.value)"><option v-for="count in 4" :key="count" :value="count">{{ count }} 次</option></select><ChevronDown :size="16" /></label>
                <div class="dose-mode-control" role="group" aria-label="剂量方式">
                  <button type="button" :class="{ active: personalPlanForm.doseMode === 'same' }" @click="setPersonalDoseMode('same')">相同剂量</button>
                  <button type="button" :class="{ active: personalPlanForm.doseMode === 'different' }" @click="setPersonalDoseMode('different')">不同剂量</button>
                </div>
              </div>
              <div class="personal-time-list structured">
                <article v-for="(schedule, index) in personalPlanForm.schedules" :key="index" class="personal-time-card">
                  <span class="schedule-index">第 {{ index + 1 }} 次</span>
                  <button type="button" class="schedule-time-button" :aria-label="`修改第 ${index + 1} 次用药时间，当前 ${schedule.time}`" @click="openPersonalTimePicker(index)"><Clock3 :size="16" /><strong>{{ schedule.time }}</strong><ChevronRight :size="16" /></button>
                  <span v-if="personalPlanForm.doseMode === 'same'" class="schedule-dose-static">{{ personalPlanForm.doseAmount || '—' }} {{ personalPlanForm.doseUnit }}</span>
                  <div v-else class="schedule-dose-editor">
                    <input v-model="schedule.doseAmount" type="number" min="0.01" step="0.01" inputmode="decimal" :aria-label="`第 ${index + 1} 次剂量数值`" />
                    <span class="schedule-dose-unit" :aria-label="`第 ${index + 1} 次剂量单位 ${personalPlanForm.doseUnit}`">{{ personalPlanForm.doseUnit }}</span>
                  </div>
                </article>
              </div>
              <p class="schedule-boundary"><Info :size="15" /> 默认时间不代表平台推荐服药时间，保存前请逐项确认。</p>
            </section>

            <section class="form-card personal-form-card">
              <div class="form-title"><CalendarDays :size="20" /><div><h3>提醒周期</h3><p>结束后不再提醒</p></div></div>
              <div class="date-grid"><label>开始日期<input v-model="personalPlanForm.start" type="date" /></label><label>结束日期<input v-model="personalPlanForm.end" type="date" /></label></div>
            </section>

            <label class="personal-source-confirm"><input v-model="personalPlanForm.sourceConfirmed" type="checkbox" /><span><strong>我已核对填写内容的来源</strong><small>内容来自医生、药师或所持药品说明书；此确认不代表平台医学审核。</small></span></label>

            <button type="submit" class="primary-button full personal-save-button"><Save :size="19" />{{ personalPlanForm.id ? '保存修改' : '保存个人提醒' }}</button>
            <p class="form-disclaimer">个人提醒始终标注为“用户自述”，不会修改或替代医院处方。</p>
          </form>
        </section>

        <section v-else-if="page === 'detail' && selectedMedication" class="screen detail-screen">
          <div class="detail-identity"><span class="avatar small">{{ currentPerson?.initials }}</span><div><span>当前服务对象</span><strong>{{ currentPerson?.name }} · {{ currentPerson?.relation }}</strong></div><button type="button" @click="showPersonSheet = true">切换</button></div>
          <section class="medicine-hero">
            <div class="medicine-hero-icon"><Pill :size="30" /></div><div><span class="status-chip" :class="statusTone(selectedMedication.status)">{{ selectedMedication.statusLabel }}</span><h2>{{ selectedMedication.name }}</h2><p>{{ selectedMedication.spec }} · {{ selectedMedication.category }}</p></div>
          </section>

          <section v-if="selectedMedication.status === 'withdrawn' || selectedMedication.status === 'stopped'" class="critical-status-card">
            <XCircle :size="24" /><div><strong>{{ selectedMedication.status === 'withdrawn' ? '该处方已撤回' : '医生已停用该药品' }}</strong><p>旧提醒已于 {{ selectedMedication.reminder.stoppedAt }} 停止，不会继续发送。请勿根据历史计划自行服用。</p></div>
          </section>
          <section v-else-if="selectedMedication.status === 'changed'" class="critical-status-card warning">
            <AlertTriangle :size="24" /><div><strong>处方关键信息已变化</strong><p>旧提醒已停止；请核对新的医院医嘱并重新确认计划，系统不会沿用旧剂量或时间。</p></div>
          </section>
          <section v-else-if="selectedMedication.status === 'missing'" class="critical-status-card warning">
            <AlertTriangle :size="24" /><div><strong>医嘱关键字段不完整</strong><p>缺少每次用量和结束日期。页面保留原始记录，但禁止自动生成提醒，不会从文字中猜测。</p></div>
          </section>
          <section v-else-if="selectedMedication.completeness === 'complete-high-risk'" class="critical-status-card warning">
            <ShieldAlert :size="24" /><div><strong>居家注射药品 · 高风险确认</strong><p>只按医生明确给出的剂量提醒，系统不会计算或调整剂量。</p></div>
          </section>
          <section v-else-if="selectedMedication.status === 'as-needed'" class="critical-status-card neutral">
            <BellOff :size="24" /><div><strong>需要时使用，不生成固定提醒</strong><p>可保留个人使用记录；如症状持续或加重，请及时就医。</p></div>
          </section>

          <section v-if="selectedMedication.safety" class="safety-banner simulated detail-safety"><div class="banner-icon"><ShieldAlert :size="22" /></div><div><span class="simulation-label">模拟安全场景，不可用于真实医疗判断</span><strong>{{ selectedMedication.safety === 'elder' ? '特殊人群提示' : selectedMedication.safety === 'high-risk' ? '高风险药品提示' : '可能重复用药提示' }}</strong><p>不会自动停药、合并处方或改变剂量，请咨询开方医生或药师核对。</p></div></section>

          <section class="detail-card source-card"><div class="detail-card-title"><HeartPulse :size="20" /><h3>医院来源</h3><span class="fact-tag">医疗事实</span></div><dl><div><dt>医疗机构</dt><dd>{{ selectedMedication.hospital }}</dd></div><div><dt>科室</dt><dd>{{ selectedMedication.department }}</dd></div><div><dt>处方时间</dt><dd>{{ selectedMedication.prescriptionAt }}</dd></div><div><dt>业务状态</dt><dd>{{ selectedMedication.businessAt }}</dd></div><div><dt>数据更新时间</dt><dd>{{ selectedMedication.updatedAt }}<small>非实时数据</small></dd></div></dl></section>

          <section class="detail-card order-card"><div class="detail-card-title"><ListChecks :size="20" /><h3>原始医嘱</h3><span class="fact-tag">医疗事实</span></div><blockquote>{{ selectedMedication.rawOrder }}</blockquote><div class="structured-order"><div><span>每次用量</span><strong>{{ selectedMedication.dose }}</strong></div><div><span>频次</span><strong>{{ selectedMedication.frequency }}</strong></div><div><span>给药途径</span><strong>{{ selectedMedication.route }}</strong></div><div><span>疗程</span><strong>{{ selectedMedication.course }}</strong></div></div><p class="source-priority"><Info :size="16" /> 结构化展示仅帮助阅读，原始医嘱优先。</p></section>

          <section class="detail-card reminder-card"><div class="detail-card-title"><Bell :size="20" /><h3>提醒计划</h3><span class="generated-tag">系统整理</span></div><template v-if="selectedMedication.reminder.enabled"><div class="active-plan"><span><CheckCircle2 :size="22" /></span><div><strong>计划已启用</strong><p>{{ selectedMedication.reminder.times.join('、') }} · {{ selectedMedication.reminder.start }} 至 {{ selectedMedication.reminder.end }}</p></div></div><button type="button" class="secondary-button full" @click="prepareReminder(selectedMedication)">调整提醒时间</button></template><template v-else-if="selectedMedication.status === 'active'"><p class="card-description">仅依据完整的结构化医嘱生成建议，时间需要您确认后才生效。</p><button type="button" class="primary-button full" @click="prepareReminder(selectedMedication)"><Bell :size="19" />确认提醒计划</button></template><template v-else><div class="blocked-plan"><BellOff :size="22" /><div><strong>不能生成固定提醒</strong><p>{{ selectedMedication.status === 'missing' ? '关键医嘱不完整，请查看原始处方或咨询医生、药师。' : selectedMedication.status === 'as-needed' ? '该药为需要时使用。' : selectedMedication.status === 'changed' ? '处方已变化，需要按新的医院医嘱重新确认。' : '处方已撤回或停用。' }}</p></div></div></template></section>

          <section v-if="selectedMedication.manualId && selectedManual" class="manual-summary-card">
            <div class="manual-summary-heading"><div><BookOpen :size="20" /><h3>药品说明书</h3></div><button type="button" aria-haspopup="dialog" @click="openManualGuide">查看更多<ChevronRight :size="18" /></button></div>
            <dl class="manual-summary-list"><div><dt>功能主治</dt><dd>{{ selectedManual.sections.functionalIndications }}</dd></div><div><dt>用法用量</dt><dd>{{ selectedManual.sections.dosage }}</dd></div><div><dt>贮藏条件</dt><dd>{{ selectedManual.sections.storage }}</dd></div></dl>
          </section>
          <div v-else class="manual-missing-card"><FileSearch :size="21" /><div><strong>未匹配到对应的结构化药品信息</strong><p>不自动选择相似药品，也不使用 AI 补齐。</p></div></div>
          <button class="feedback-entry detail-feedback" type="button" @click="openFeedback('prescription-or-reminder', selectedMedication.id)"><CircleHelp :size="20" /><span><strong>这条处方或提醒有问题</strong><small>反馈时不携带完整药名、剂量或处方内容</small></span><ChevronRight :size="20" /></button>
        </section>

        <section v-else-if="page === 'reminder' && selectedMedication" class="screen reminder-screen">
          <div class="plan-source"><span class="generated-tag">系统整理建议</span><h2>{{ selectedMedication.shortName }}</h2><p>{{ selectedMedication.dose }} · {{ selectedMedication.frequency }} · {{ selectedMedication.route }}</p></div>
          <div class="confirm-notice"><AlertCircle :size="21" /><p>“{{ selectedMedication.frequency }}”不会被系统擅自解释为固定时点。请结合医生交代和日常作息，逐项确认。</p></div>
          <section class="form-card"><div class="form-title"><Clock3 :size="20" /><div><h3>每天用药时间</h3><p>使用统一半小时轮盘确认，不会自动生效</p></div></div><div class="time-inputs"><div v-for="(time, index) in reminderForm.times" :key="index" class="time-row"><label>第 {{ index + 1 }} 次</label><button type="button" class="reminder-time-button" :aria-label="`修改第 ${index + 1} 次用药时间，当前 ${time}`" @click="openReminderTimePicker(index)"><Clock3 :size="16" /><strong>{{ time }}</strong><ChevronRight :size="16" /></button><button v-if="reminderForm.times.length > 1" type="button" aria-label="删除时间" @click="removeReminderTime(index)"><X :size="18" /></button></div><button v-if="reminderForm.times.length < 4" type="button" class="add-time" @click="addReminderTime">+ 添加一个时间</button></div></section>
          <section class="form-card"><div class="form-title"><CalendarDays :size="20" /><div><h3>起止日期</h3><p>超出疗程后不再提醒</p></div></div><div class="date-grid"><label>开始日期<input v-model="reminderForm.start" type="date" /></label><label>结束日期<input v-model="reminderForm.end" type="date" /></label></div></section>
          <section v-if="selectedMedication.completeness === 'complete-high-risk'" class="high-risk-confirm"><ShieldAlert :size="22" /><div><strong>高风险确认</strong><p>仅按医生原始医嘱中的明确剂量提醒，系统不会计算或调整剂量。</p><label><input v-model="reminderForm.highRiskConfirmed" type="checkbox" /> 我已核对医生给出的明确剂量</label></div></section>
          <section class="confirm-summary"><h3>确认后将发生</h3><p><Check :size="17" /> 小程序内计划立即启用</p><p><Check :size="17" /> 模拟微信消息进入发送队列</p><p><Check :size="17" /> 已服、稍后、跳过等操作形成个人记录</p></section>
          <button type="button" class="primary-button full sticky-action" @click="confirmReminder"><Bell :size="19" />确认并启用提醒</button>
          <p class="form-disclaimer">启用提醒不代表改变医院处方；如对剂量、频次或疗程有疑问，请先咨询医生或药师。</p>
        </section>

          <section v-else-if="page === 'manual-detail' && selectedManual" class="screen manual-detail-screen">
          <section class="manual-title-card"><h2>{{ selectedManual.name }}</h2><p>{{ selectedManual.spec }} · {{ selectedManual.manufacturer }}</p><dl><div><dt>批准文号</dt><dd>{{ selectedManual.approval }}</dd></div><div><dt>来源</dt><dd>{{ selectedManual.sourceKind === 'third-party-structured-api' ? '第三方信息源' : selectedManual.source }}</dd></div></dl></section>
          <div class="manual-boundary"><AlertTriangle :size="21" /><p>本说明书不能判断您是否适合服用该药，不替代医生诊疗或药师指导。</p></div>
          <section class="manual-summary-card standalone">
            <div class="manual-summary-heading"><div><BookOpen :size="20" /><h3>药品说明书</h3></div><button type="button" aria-haspopup="dialog" @click="openManualGuide">查看更多<ChevronRight :size="18" /></button></div>
            <dl class="manual-summary-list"><div><dt>功能主治</dt><dd>{{ selectedManual.sections.functionalIndications }}</dd></div><div><dt>用法用量</dt><dd>{{ selectedManual.sections.dosage }}</dd></div><div><dt>贮藏条件</dt><dd>{{ selectedManual.sections.storage }}</dd></div></dl>
          </section>
          <p class="pdf-note">请继续核对药品名称、批准文号、规格和厂家；结构化信息与包装内说明书不一致时，以包装内说明书并咨询医生或药师。</p>
        </section>
      </main>

      <nav v-if="page === 'root'" class="bottom-nav" aria-label="主要导航">
        <button type="button" :class="{ active: nav === 'today' }" @click="setNav('today')"><Home :size="22" /><span>今日</span></button>
        <button type="button" :class="{ active: nav === 'medications' }" @click="setNav('medications')"><Pill :size="22" /><span>我的用药</span></button>
        <button type="button" :class="{ active: nav === 'records' }" @click="setNav('records')"><CalendarDays :size="22" /><span>记录</span></button>
        <button type="button" :class="{ active: nav === 'manual' }" @click="setNav('manual')"><BookOpen :size="22" /><span>说明书</span></button>
      </nav>

      <Transition name="fade"><div v-if="showPersonSheet || showScenarioSheet || showActionSheet || showSnoozeSheet || showPauseSheet || showFeedbackSheet || showManualGuideSheet || editingPersonalTimeIndex >= 0 || editingReminderTimeIndex >= 0" class="scrim" @click="showPersonSheet = showScenarioSheet = showActionSheet = showSnoozeSheet = showPauseSheet = showFeedbackSheet = showManualGuideSheet = false; closePersonalTimePicker()"></div></Transition>

      <Transition name="sheet"><section v-if="showManualGuideSheet && selectedManual" class="bottom-sheet manual-guide-sheet" aria-modal="true" role="dialog" aria-labelledby="manual-guide-title"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">{{ selectedManual.sourceKind === 'third-party-structured-api' ? '供应商结构化字段' : '已核对官方样本' }}</p><h2 id="manual-guide-title">用药指南</h2></div><button type="button" aria-label="关闭用药指南" @click="showManualGuideSheet = false"><X :size="22" /></button></div><div class="manual-guide-boundary"><ShieldCheck :size="19" /><p>请以包装内说明书为准。</p></div><div v-if="selectedManual.prescriptionOnly" class="manual-prescription-warning"><AlertTriangle :size="18" /><p><strong>本品为处方药</strong><br>说明书查询不能替代医生处方或药师指导，请勿据此自行选药。</p></div><section class="guide-key-points"><h3>说明书摘要</h3><dl><div><dt>功能主治</dt><dd>{{ selectedManual.sections.functionalIndications }}</dd></div><div><dt>用法用量</dt><dd>{{ selectedManual.sections.dosage }}</dd></div><div><dt>贮藏条件</dt><dd>{{ selectedManual.sections.storage }}</dd></div></dl></section><section class="guide-details"><h3>用药指南详细信息</h3><dl><div><dt>药品通用名</dt><dd>{{ selectedManual.guide.genericName }}</dd></div><div><dt>商品名</dt><dd>{{ selectedManual.guide.brandName }}</dd></div><div><dt>禁忌</dt><dd>{{ selectedManual.guide.contraindications }}</dd></div><div><dt>注意事项</dt><dd>{{ selectedManual.guide.precautions }}</dd></div><div><dt>不良反应</dt><dd>{{ selectedManual.guide.adverseReactions }}</dd></div><div><dt>药物相互作用</dt><dd>{{ selectedManual.guide.interactions }}</dd></div><div><dt>有效期</dt><dd>{{ selectedManual.guide.shelfLife }}</dd></div><div><dt>包装</dt><dd>{{ selectedManual.guide.packaging }}</dd></div><div><dt>批准文号</dt><dd>{{ selectedManual.approval }}</dd></div><div><dt>上市许可持有人</dt><dd>{{ selectedManual.guide.marketingAuthorizationHolder }}</dd></div><div><dt>生产厂家</dt><dd>{{ selectedManual.manufacturer }}</dd></div></dl></section><button type="button" class="primary-button full" :disabled="!selectedManual.pdfAvailable" @click="openOfficialPdf"><FileSearch :size="19" />{{ selectedManual.pdfAvailable ? '查看匹配的官方 PDF' : '匹配的官方 PDF 待接入' }}</button></section></Transition>

      <Transition name="sheet"><section v-if="editingPersonalTimeIndex >= 0 || editingReminderTimeIndex >= 0" class="bottom-sheet personal-time-picker" aria-modal="true" role="dialog" aria-labelledby="personal-time-picker-title"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">{{ editingPersonalTimeIndex >= 0 ? `个人提醒 · 第 ${editingPersonalTimeIndex + 1} 次` : `医院提醒 · 第 ${editingReminderTimeIndex + 1} 次` }}</p><h2 id="personal-time-picker-title">修改用药时间</h2></div><button type="button" aria-label="关闭时间选择" @click="closePersonalTimePicker"><X :size="22" /></button></div><div class="time-wheel-value" aria-live="polite"><strong>{{ sharedTimePickerValue.join(':') }}</strong><span>30 分钟间隔</span></div><div class="vant-time-picker-wrap"><TimePicker v-model="sharedTimePickerValue" :filter="halfHourTimeFilter" :show-toolbar="false" :visible-option-num="3" :option-height="44" /></div><p class="time-picker-note"><Info :size="16" /> 时间由您根据实际医嘱和作息确认，平台不提供服药时间建议。</p><button type="button" class="primary-button full" @click="applyPersonalTime"><Check :size="18" />确认时间</button></section></Transition>

      <Transition name="sheet"><section v-if="showPersonSheet" class="bottom-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">服务对象</p><h2>查看谁的用药</h2></div><button type="button" @click="showPersonSheet = false"><X :size="22" /></button></div><p class="sheet-intro">家属处方需由上游确认亲情关系、授权范围及必要认证。</p><div class="person-list"><button v-for="person in people" :key="person.id" type="button" :class="{ selected: currentPersonId === person.id }" @click="switchPerson(person)"><span class="avatar">{{ person.initials }}</span><span><strong>{{ person.name }} <i>{{ person.relation }}</i></strong><small>{{ person.subtitle }}</small></span><span v-if="person.permission === 'expired'" class="status-chip danger">已失效</span><Check v-else-if="currentPersonId === person.id" :size="20" /></button></div></section></Transition>

      <Transition name="sheet"><section v-if="showScenarioSheet" class="bottom-sheet scenario-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">原型验收</p><h2>切换页面状态</h2></div><button type="button" @click="showScenarioSheet = false"><X :size="22" /></button></div><p class="sheet-intro">只改变本地模拟状态，不会访问真实身份、处方或消息接口。</p><div class="scenario-list"><button v-for="item in scenarioCatalog" :key="item.id" type="button" :class="{ selected: scenario === item.id }" @click="chooseScenario(item.id)"><span><strong>{{ item.label }}</strong><small>{{ item.hint }}</small></span><Check v-if="scenario === item.id" :size="19" /><ChevronRight v-else :size="19" /></button></div></section></Transition>

      <Transition name="sheet"><section v-if="showActionSheet && currentTask" class="bottom-sheet action-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="action-med"><span class="task-time-large">{{ currentTask.time }}</span><div><span class="status-chip danger">提醒到时</span><h2>{{ currentTask.medication.shortName }}</h2><p>{{ currentTask.detail }}</p></div><button type="button" @click="showActionSheet = false"><X :size="22" /></button></div><div class="action-notice">请按医生原始医嘱处理；本页面不提供补服、加倍或调整剂量建议。</div><div class="primary-actions"><button type="button" class="taken-action" @click="recordAction('taken')"><CheckCircle2 :size="24" /><span><strong>{{ isFamily ? '代记已服' : '已服' }}</strong><small>{{ isFamily ? '将标注实际操作者' : '记录当前操作时间' }}</small></span></button><button type="button" @click="openSnooze"><Clock3 :size="24" /><span><strong>稍后提醒</strong><small>10 分钟至 2 小时</small></span></button><button type="button" @click="recordAction('skipped')"><XCircle :size="24" /><span><strong>跳过</strong><small>系统不评价是否应该跳过</small></span></button><button type="button" @click="openPause"><Pause :size="24" /><span><strong>暂停计划</strong><small>不等同于医生停药</small></span></button></div><p class="action-fact"><Info :size="15" /> 所有结果均为用户操作记录，不能证明药物实际服下。</p></section></Transition>

      <Transition name="sheet"><section v-if="showSnoozeSheet" class="bottom-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">稍后提醒</p><h2>选择延后时间</h2></div><button type="button" @click="showSnoozeSheet = false"><X :size="22" /></button></div><div class="snooze-grid"><button v-for="option in [{m:10,l:'10 分钟'},{m:20,l:'20 分钟'},{m:30,l:'30 分钟'},{m:60,l:'1 小时'},{m:120,l:'2 小时'}]" :key="option.m" type="button" :disabled="snoozeDisabled(option.m)" @click="recordAction('snoozed', option.m)">{{ option.l }}<small v-if="snoozeDisabled(option.m)">接近下次计划，不可选</small></button></div><div class="conflict-note"><AlertTriangle :size="18" /> 若延后接近下一次计划，请按医嘱处理，不要自行补服或加倍。</div></section></Transition>

      <Transition name="sheet"><section v-if="showPauseSheet" class="bottom-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">暂停提醒</p><h2>设置暂停时段</h2></div><button type="button" @click="showPauseSheet = false"><X :size="22" /></button></div><div class="pause-fields"><label>开始时间<input v-model="pauseForm.start" /></label><label>恢复时间<input v-model="pauseForm.end" /></label></div><div class="critical-copy"><AlertTriangle :size="20" /><p><strong>暂停提醒不等同于医生停药</strong><br>仅停止消息和小程序内提醒，不改变医院处方。</p></div><button type="button" class="primary-button full" @click="recordAction('paused')">确认暂停提醒</button></section></Transition>

      <Transition name="sheet"><section v-if="showFeedbackSheet" class="bottom-sheet feedback-sheet" aria-modal="true" role="dialog"><div class="sheet-handle"></div><div class="sheet-title"><div><p class="eyebrow">健康九江意见反馈</p><h2>即将跳转反馈页面</h2></div><button type="button" @click="showFeedbackSheet = false"><X :size="22" /></button></div><div class="feedback-preview"><span><MessageSquareWarning :size="22" /></span><div><strong>跳转路由</strong><code>{{ feedbackTarget?.route }}</code></div></div><dl><div><dt>问题类型</dt><dd>{{ feedbackTarget?.query.issueType }}</dd></div><div><dt>脱敏记录标识</dt><dd>{{ feedbackTarget?.query.recordRef }}</dd></div></dl><div class="privacy-note"><ShieldCheck :size="19" /><p>不会携带姓名、完整药名、剂量或处方内容。反馈工单由既有模块处理，本原型不重复建设。</p></div><button type="button" class="primary-button full" @click="showFeedbackSheet = false; showToast('已演示跳转入口，未打开真实反馈模块')">确认跳转（原型）</button></section></Transition>

      <Transition name="toast"><div v-if="toast" class="toast-message"><CheckCircle2 :size="19" />{{ toast }}</div></Transition>
    </div>
  </div>
</template>
