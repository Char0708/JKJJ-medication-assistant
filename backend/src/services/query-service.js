import { DateTime } from 'luxon';
import { config } from '../config.js';
import { getPool, withTransaction } from '../db.js';
import { generateInstancesForPlan, refreshDueStates } from './reminder-service.js';

const formatTime = (value) => String(value || '').slice(0, 5);
const numberText = (value) => value == null ? null : String(Number(value));

function localDateTime(sqlUtc, format = 'yyyy-LL-dd HH:mm') {
  if (!sqlUtc) return '';
  return DateTime.fromSQL(String(sqlUtc), { zone: 'utc' }).setZone(config.timezone).toFormat(format);
}

function medicationStatus(row) {
  if (row.prescriptionStatus === 'withdrawn' || row.itemStatus === 'withdrawn') return ['withdrawn', '已撤方'];
  if (row.prescriptionStatus === 'stopped' || row.itemStatus === 'stopped') return ['stopped', '医生已停用'];
  if (row.prescriptionStatus === 'changed' || row.itemStatus === 'changed') return ['changed', '处方已变化 · 待重新确认'];
  if (row.asNeeded || row.completeness === 'as-needed') return ['as-needed', '按需使用'];
  if (!['complete', 'complete-high-risk'].includes(row.completeness)) return ['missing', '医嘱信息不完整'];
  return ['active', row.highRisk ? '当前用药 · 高风险确认' : '当前用药'];
}

export async function listMedications(subjectId) {
  const [rows] = await getPool().execute(
    `SELECT i.id, i.drug_name AS name, i.short_name AS shortName, i.category,
            i.specification AS spec, i.dosage_text AS dose, i.frequency_text AS frequency,
            i.route, i.raw_order AS rawOrder, i.course_start AS courseStart, i.course_end AS courseEnd,
            i.completeness, i.as_needed AS asNeeded, i.high_risk AS highRisk,
            i.manual_ref AS manualId, i.status AS itemStatus, i.version AS itemVersion,
            p.id AS prescriptionId, p.hospital_name AS hospital, p.department_name AS department,
            p.status AS prescriptionStatus, p.dispensed_status AS dispensedStatus,
            p.prescribed_at AS prescriptionAt, p.business_at AS businessAt,
            p.source_updated_at AS sourceUpdatedAt, p.source_version AS sourceVersion,
            rp.id AS planId, rp.state AS planState, rp.start_date AS planStart,
            rp.end_date AS planEnd, rp.stop_reason AS planStopReason, rp.version AS planVersion,
            rp.updated_at AS planUpdatedAt
       FROM prescription_items i
       JOIN hospital_prescriptions p ON p.id = i.prescription_id
       LEFT JOIN reminder_plans rp ON rp.prescription_item_id = i.id
      WHERE i.subject_id = ?
      ORDER BY FIELD(p.status, 'active','record-only','changed','withdrawn','stopped','historical'), p.prescribed_at DESC`,
    [subjectId]
  );
  const planIds = rows.map((row) => row.planId).filter(Boolean);
  const schedulesByPlan = new Map();
  if (planIds.length) {
    const placeholders = planIds.map(() => '?').join(',');
    const [schedules] = await getPool().execute(
      `SELECT plan_id AS planId, local_time AS scheduleTime FROM reminder_plan_schedules
        WHERE active = TRUE AND plan_id IN (${placeholders}) ORDER BY plan_id, sequence_no`,
      planIds
    );
    for (const schedule of schedules) {
      if (!schedulesByPlan.has(schedule.planId)) schedulesByPlan.set(schedule.planId, []);
      schedulesByPlan.get(schedule.planId).push(formatTime(schedule.scheduleTime));
    }
  }
  return rows.map((row) => {
    const [status, statusLabel] = medicationStatus(row);
    const course = row.courseStart && row.courseEnd
      ? `${row.courseStart} 至 ${row.courseEnd}`
      : row.courseStart ? `${row.courseStart} 起，结束日期未提供` : '原始医嘱未提供完整疗程';
    return {
      id: row.id,
      prescriptionId: row.prescriptionId,
      name: row.name,
      shortName: row.shortName,
      category: row.category,
      spec: row.spec || '未提供',
      dose: row.dose || '原始医嘱中未提供',
      frequency: row.frequency || '未提供',
      route: row.route || '未提供',
      course,
      rawOrder: row.rawOrder,
      hospital: row.hospital,
      department: row.department || '科室未提供',
      prescriptionAt: localDateTime(row.prescriptionAt),
      businessAt: row.businessAt ? `${localDateTime(row.businessAt)} 发药` : '业务时间未提供',
      updatedAt: localDateTime(row.sourceUpdatedAt),
      status,
      statusLabel,
      dispensed: row.dispensedStatus === 'dispensed',
      completeness: row.completeness,
      highRisk: Boolean(row.highRisk),
      version: row.itemVersion,
      sourceVersion: row.sourceVersion,
      reminder: {
        id: row.planId || null,
        enabled: row.planState === 'active',
        state: row.planState || 'not-created',
        times: schedulesByPlan.get(row.planId) || [],
        start: row.planStart || '',
        end: row.planEnd || '',
        stopReason: row.planStopReason || null,
        stoppedAt: ['withdrawn', 'stopped', 'changed'].includes(status)
          ? localDateTime(row.planUpdatedAt || row.sourceUpdatedAt)
          : null,
        version: row.planVersion || 0
      },
      manualId: row.manualId,
      safety: row.highRisk ? 'high-risk' : null
    };
  });
}

export async function listPersonalReminders(subjectId) {
  const [rows] = await getPool().execute(
    `SELECT pr.id, pr.drug_name AS drugName, pr.dose_amount AS doseAmount, pr.dose_unit AS doseUnit,
            pr.dose_mode AS doseMode, pr.instructions, pr.status, pr.version,
            pr.created_by_user_id AS createdByUserId, u.display_name AS createdByName,
            ss.owner_user_id AS ownerUserId,
            rp.id AS planId, rp.start_date AS startDate, rp.end_date AS endDate, rp.state AS planState
       FROM personal_reminders pr
       JOIN users u ON u.id = pr.created_by_user_id
       JOIN service_subjects ss ON ss.id = pr.subject_id
       LEFT JOIN reminder_plans rp ON rp.personal_reminder_id = pr.id
      WHERE pr.subject_id = ? AND pr.deleted_at IS NULL AND pr.status <> 'deleted'
      ORDER BY pr.created_at DESC`,
    [subjectId]
  );
  const planIds = rows.map((row) => row.planId).filter(Boolean);
  const schedulesByPlan = new Map();
  if (planIds.length) {
    const [schedules] = await getPool().execute(
      `SELECT plan_id AS planId, local_time AS scheduleTime, dose_amount AS doseAmount, dose_unit AS doseUnit
         FROM reminder_plan_schedules WHERE active = TRUE AND plan_id IN (${planIds.map(() => '?').join(',')})
        ORDER BY plan_id, sequence_no`,
      planIds
    );
    for (const schedule of schedules) {
      if (!schedulesByPlan.has(schedule.planId)) schedulesByPlan.set(schedule.planId, []);
      schedulesByPlan.get(schedule.planId).push({
        time: formatTime(schedule.scheduleTime),
        doseAmount: numberText(schedule.doseAmount),
        doseUnit: schedule.doseUnit
      });
    }
  }
  return rows.map((row) => {
    const schedules = schedulesByPlan.get(row.planId) || [];
    return {
      id: row.id,
      personId: subjectId,
      drugName: row.drugName,
      doseAmount: numberText(row.doseAmount),
      doseUnit: row.doseUnit,
      doseMode: row.doseMode,
      doseText: row.doseMode === 'same' ? `每次 ${numberText(row.doseAmount)} ${row.doseUnit}` : '各次剂量不同',
      frequency: schedules.length,
      schedules,
      times: schedules.map((schedule) => schedule.time),
      start: row.startDate,
      end: row.endDate,
      instructions: row.instructions || '',
      notes: row.instructions || '',
      status: row.status === 'active' && row.planState === 'active' ? 'active' : 'paused',
      sourceType: 'user-statement',
      sourceLabel: '用户自述',
      createdBy: row.createdByUserId === row.ownerUserId ? '本人创建' : `由家属${row.createdByName}创建`,
      updatedBy: row.createdByName,
      version: row.version
    };
  });
}

export async function listToday(subjectId) {
  await withTransaction(async (connection) => {
    const [plans] = await connection.execute(
      `SELECT id FROM reminder_plans WHERE subject_id = ? AND state IN ('active','paused')`,
      [subjectId]
    );
    for (const plan of plans) await generateInstancesForPlan(connection, plan.id);
    await refreshDueStates(connection);
  });
  const start = DateTime.now().setZone(config.timezone).startOf('day').toUTC().toSQL({ includeOffset: false });
  const end = DateTime.now().setZone(config.timezone).endOf('day').toUTC().toSQL({ includeOffset: false });
  const [rows] = await getPool().execute(
    `SELECT i.id, i.state, i.due_at AS dueAt, i.original_scheduled_at AS originalAt,
            rp.id AS planId, rp.source_kind AS sourceKind, rp.personal_reminder_id AS personalReminderId,
            pi.id AS medicationId, pi.drug_name AS hospitalDrugName, pi.short_name AS hospitalShortName,
            pi.dosage_text AS hospitalDose, pi.route, pi.high_risk AS highRisk,
            pr.drug_name AS personalDrugName, pr.dose_mode AS doseMode,
            s.dose_amount AS scheduleDoseAmount, s.dose_unit AS scheduleDoseUnit,
            ss.owner_user_id AS ownerUserId,
            ra.actor_user_id AS actionActorId, ra.action_type AS lastAction
       FROM reminder_instances i
       JOIN reminder_plans rp ON rp.id = i.plan_id
       JOIN reminder_plan_schedules s ON s.id = i.schedule_id
       JOIN service_subjects ss ON ss.id = i.subject_id
       LEFT JOIN prescription_items pi ON pi.id = rp.prescription_item_id
       LEFT JOIN personal_reminders pr ON pr.id = rp.personal_reminder_id
       LEFT JOIN reminder_actions ra ON ra.id = (
         SELECT ra2.id FROM reminder_actions ra2 WHERE ra2.instance_id = i.id ORDER BY ra2.acted_at DESC LIMIT 1
       )
      WHERE i.subject_id = ? AND i.original_scheduled_at BETWEEN ? AND ? AND i.state <> 'cancelled'
      ORDER BY i.due_at`,
    [subjectId, start, end]
  );
  const mapState = (row) => {
    if (row.state === 'taken') return row.actionActorId && row.actionActorId !== row.ownerUserId ? 'done-by-family' : 'done';
    if (row.state === 'skipped') return 'skipped';
    if (row.state === 'snoozed') return 'snoozed';
    if (row.state === 'due') return 'due';
    if (row.state === 'unrecorded') return 'unrecorded';
    if (row.state === 'paused') return 'paused';
    return 'upcoming';
  };
  return rows.map((row) => {
    const personal = row.sourceKind === 'personal';
    const name = personal ? row.personalDrugName : row.hospitalDrugName;
    const localDue = DateTime.fromSQL(row.dueAt, { zone: 'utc' }).setZone(config.timezone);
    const dose = personal
      ? `${numberText(row.scheduleDoseAmount)} ${row.scheduleDoseUnit}`
      : row.hospitalDose;
    return {
      key: row.id,
      instanceId: row.id,
      medicationId: personal ? `personal-${row.personalReminderId}` : row.medicationId,
      planId: personal ? row.personalReminderId : row.planId,
      medication: { id: personal ? `personal-${row.personalReminderId}` : row.medicationId, name, shortName: personal ? name : row.hospitalShortName, personal },
      time: localDue.toFormat('HH:mm'),
      period: personal ? '个人提醒' : localDue.hour < 12 ? '上午' : localDue.hour < 18 ? '下午' : '晚上',
      detail: personal ? `${dose} · 用户自述` : `${dose || '按原始医嘱'} · ${row.route || ''}`,
      state: mapState(row),
      personal,
      highRisk: Boolean(row.highRisk),
      lastAction: row.lastAction || null
    };
  });
}

export async function getRecords(subjectId, days) {
  const now = DateTime.now().setZone(config.timezone);
  const startLocal = now.startOf('day').minus({ days: days - 1 });
  const endLocal = now.endOf('day');
  const [rows] = await getPool().execute(
    `SELECT i.id, i.state, i.original_scheduled_at AS scheduledAt,
            COALESCE(pi.short_name, pr.drug_name) AS drugName,
            ra.action_type AS actionType, ra.acted_at AS actedAt,
            ra.actor_user_id AS actorId, u.display_name AS actorName,
            ss.owner_user_id AS ownerUserId
       FROM reminder_instances i
       JOIN reminder_plans rp ON rp.id = i.plan_id
       JOIN service_subjects ss ON ss.id = i.subject_id
       LEFT JOIN prescription_items pi ON pi.id = rp.prescription_item_id
       LEFT JOIN personal_reminders pr ON pr.id = rp.personal_reminder_id
       LEFT JOIN reminder_actions ra ON ra.id = (
         SELECT ra2.id FROM reminder_actions ra2 WHERE ra2.instance_id = i.id ORDER BY ra2.acted_at DESC LIMIT 1
       )
       LEFT JOIN users u ON u.id = ra.actor_user_id
      WHERE i.subject_id = ? AND i.original_scheduled_at BETWEEN ? AND ?
        AND i.state NOT IN ('cancelled','paused')
      ORDER BY i.original_scheduled_at DESC`,
    [subjectId, startLocal.toUTC().toSQL({ includeOffset: false }), endLocal.toUTC().toSQL({ includeOffset: false })]
  );
  const byDate = new Map();
  for (const row of rows) {
    const scheduled = DateTime.fromSQL(row.scheduledAt, { zone: 'utc' }).setZone(config.timezone);
    const key = scheduled.toISODate();
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push({ ...row, scheduled });
  }
  const labels = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  const resultRows = [];
  let planned = 0;
  let recorded = 0;
  for (let index = 0; index < days; index += 1) {
    const date = now.startOf('day').minus({ days: index });
    const items = byDate.get(date.toISODate()) || [];
    const recordedItems = items.filter((item) => item.actionType);
    planned += items.length;
    recorded += recordedItems.length;
    resultRows.push({
      date: date.toFormat('LL-dd'),
      weekday: index === 0 ? '今天' : labels[date.weekday - 1],
      planned: items.length,
      recorded: recordedItems.length,
      items: items.map((item) => {
        const actionLabels = { taken: '已服', snoozed: '稍后提醒', skipped: '跳过', paused: '暂停' };
        const actionTime = item.actedAt ? DateTime.fromSQL(item.actedAt, { zone: 'utc' }).setZone(config.timezone) : item.scheduled;
        return {
          time: actionTime.toFormat('HH:mm'),
          name: item.drugName,
          action: item.actionType ? actionLabels[item.actionType] : '未记录',
          operator: item.actionType ? (item.actorId === item.ownerUserId ? '本人记录' : `由家属${item.actorName}代记`) : '无操作记录'
        };
      })
    });
  }
  return { days, planned, recorded, rows: resultRows };
}
