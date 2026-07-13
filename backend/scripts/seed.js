import { randomUUID } from 'node:crypto';
import { DateTime } from 'luxon';
import { config } from '../src/config.js';
import { closePool, withTransaction } from '../src/db.js';
import { enqueueUpcomingMessages } from '../src/services/outbox-service.js';
import { generateInstancesForPlan, refreshDueStates } from '../src/services/reminder-service.js';

if (config.env === 'production' || !config.db.database.includes('medication_assistant')) {
  throw new Error('拒绝重置非演示数据库；DB_NAME 必须包含 medication_assistant 且 NODE_ENV 不能为 production。');
}

const localNow = DateTime.now().setZone(config.timezone);
const utc = (local) => local.toUTC().toSQL({ includeOffset: false });
const date = (offset) => localNow.plus({ days: offset }).toISODate();
const at = (offset, time) => DateTime.fromISO(`${date(offset)}T${time}`, { zone: config.timezone });

const users = [
  ['user-self', '陈安宁', 'active'],
  ['user-mother', '李秀兰', 'active'],
  ['user-father', '陈国华', 'active'],
  ['user-admin', '演示管理员', 'active']
];

const subjects = [
  ['self', 'user-self', '陈安宁', '本人', '陈', 'active'],
  ['mother', 'user-mother', '李秀兰', '母亲', '李', 'active'],
  ['father', 'user-father', '陈国华', '父亲', '陈', 'active']
];

const prescriptions = [
  {
    id: 'rx-amlodipine', subject: 'self', hospital: '九江市第一人民医院', department: '心血管内科门诊',
    status: 'active', dispensed: 'dispensed', type: 'chronic', prescribed: at(-6, '10:32'), business: at(-5, '09:16'),
    validUntil: date(30), version: 'rx-amlodipine-v1',
    item: ['med-amlodipine', '苯磺酸氨氯地平片', '氨氯地平片', '口服药', '5mg × 14片', 1, '片', '每次 1 片', 'QD', '每日 1 次', '口服', '苯磺酸氨氯地平片 5mg，口服，每日一次，每次一片，连续30天。', -5, 30, 'complete', false, false, true, 'manual-amlodipine']
  },
  {
    id: 'rx-amoxicillin', subject: 'self', hospital: '九江学院附属医院', department: '呼吸内科门诊',
    status: 'active', dispensed: 'dispensed', type: 'outpatient', prescribed: at(-4, '14:08'), business: at(-3, '15:12'),
    validUntil: date(4), version: 'rx-amoxicillin-v1',
    item: ['med-amoxicillin', '阿莫西林胶囊', '阿莫西林胶囊', '口服药', '0.25g × 24粒', 2, '粒', '每次 2 粒', 'TID', '每日 3 次', '口服', '阿莫西林胶囊 0.25g，口服，每日三次，每次两粒，共7天。', -3, 4, 'complete', false, false, true, 'manual-amoxicillin']
  },
  {
    id: 'rx-missing', subject: 'self', hospital: '九江市中医医院', department: '呼吸科门诊',
    status: 'active', dispensed: 'dispensed', type: 'outpatient', prescribed: at(-3, '09:45'), business: at(-3, '10:33'),
    validUntil: null, version: 'rx-missing-v1',
    item: ['med-missing', '复方甘草片', '复方甘草片', '口服药', '100片', null, null, null, 'TID', '每日 3 次', '口服', '复方甘草片，口服，一日三次。', -3, null, 'missing-dose-and-end', false, false, false, null]
  },
  {
    id: 'rx-as-needed', subject: 'self', hospital: '九江市第一人民医院', department: '呼吸内科门诊',
    status: 'active', dispensed: 'dispensed', type: 'outpatient', prescribed: at(-8, '11:20'), business: at(-8, '11:58'),
    validUntil: date(20), version: 'rx-as-needed-v1',
    item: ['med-as-needed', '沙丁胺醇吸入气雾剂', '沙丁胺醇吸入剂', '吸入药', '100μg/揿', null, '揿', '每次 1–2 揿', 'PRN', '需要时使用', '吸入', '喘息发作时吸入1–2揿，如症状持续请及时就医。', -8, 20, 'as-needed', true, false, false, null]
  },
  {
    id: 'rx-withdrawn', subject: 'self', hospital: '九江市第一人民医院', department: '心血管内科门诊',
    status: 'withdrawn', dispensed: 'not-dispensed', type: 'outpatient', prescribed: at(-10, '10:32'), business: at(-10, '11:05'),
    validUntil: date(15), version: 'rx-withdrawn-v2',
    item: ['med-withdrawn', '缬沙坦胶囊', '缬沙坦胶囊', '口服药', '80mg × 7粒', 1, '粒', '每次 1 粒', 'QD', '每日 1 次', '口服', '缬沙坦胶囊 80mg，口服，每日一次，每次一粒。', -10, 15, 'complete', false, false, true, null]
  },
  {
    id: 'rx-stopped', subject: 'self', hospital: '九江学院附属医院', department: '风湿免疫科门诊',
    status: 'stopped', dispensed: 'dispensed', type: 'outpatient', prescribed: at(-12, '08:42'), business: at(-12, '09:16'),
    validUntil: date(10), version: 'rx-stopped-v2',
    item: ['med-stopped', '甲泼尼龙片', '甲泼尼龙片', '口服药', '4mg × 24片', 2, '片', '每次 2 片', 'QD', '每日 1 次', '口服', '甲泼尼龙片 4mg，口服，每日一次，每次两片。', -12, 10, 'complete', false, false, true, null]
  },
  {
    id: 'rx-metformin', subject: 'mother', hospital: '九江市第一人民医院', department: '内分泌科门诊',
    status: 'active', dispensed: 'dispensed', type: 'chronic', prescribed: at(-20, '09:28'), business: at(-19, '08:46'),
    validUntil: date(70), version: 'rx-metformin-v1',
    item: ['med-metformin', '盐酸二甲双胍缓释片', '二甲双胍缓释片', '口服药', '0.5g × 30片', 1, '片', '每次 1 片', 'BID', '每日 2 次', '口服', '盐酸二甲双胍缓释片0.5g，随餐口服，每日两次，每次一片。', -19, 70, 'complete', false, false, true, 'manual-metformin']
  },
  {
    id: 'rx-insulin', subject: 'mother', hospital: '九江市第一人民医院', department: '内分泌科门诊',
    status: 'active', dispensed: 'dispensed', type: 'chronic', prescribed: at(-20, '09:32'), business: at(-19, '08:48'),
    validUntil: date(20), version: 'rx-insulin-v1',
    item: ['med-insulin', '门冬胰岛素注射液', '门冬胰岛素', '居家注射', '3ml:300单位', 6, '单位（U）', '早餐前 6 单位', 'QD', '每日 1 次', '皮下注射', '早餐前皮下注射6单位；不得自行调整剂量，如饮食或血糖变化请联系医生。', -19, 20, 'complete-high-risk', false, true, true, null]
  }
];

const plans = [
  ['plan-amlodipine', 'self', 'med-amlodipine', date(-29), date(30), ['08:00']],
  ['plan-amoxicillin', 'self', 'med-amoxicillin', date(-3), date(4), ['09:30', '14:00', '20:00']],
  ['plan-metformin', 'mother', 'med-metformin', date(-19), date(70), ['08:00', '18:00']],
  ['plan-insulin', 'mother', 'med-insulin', date(-19), date(20), ['07:30']]
];

try {
  await withTransaction(async (connection) => {
    for (const table of ['api_idempotency', 'message_attempts', 'message_outbox', 'reminder_actions', 'reminder_instances',
      'reminder_plan_schedules', 'reminder_plans', 'personal_reminders', 'prescription_items',
      'hospital_prescriptions', 'audit_logs', 'family_authorizations', 'service_subjects', 'users']) {
      await connection.query(`DELETE FROM \`${table}\``);
    }
    for (const row of users) await connection.execute('INSERT INTO users (id, display_name, status) VALUES (?, ?, ?)', row);
    for (const row of subjects) {
      await connection.execute(
        'INSERT INTO service_subjects (id, owner_user_id, display_name, relation_label, initials, status) VALUES (?, ?, ?, ?, ?, ?)', row
      );
    }
    await connection.execute(
      `INSERT INTO family_authorizations
        (id, caregiver_user_id, subject_id, status, scopes, verified_at, expires_at)
       VALUES ('auth-self-mother', 'user-self', 'mother', 'active', ?, ?, ?),
              ('auth-self-father', 'user-self', 'father', 'expired', JSON_ARRAY(), ?, ?)`,
      [JSON.stringify(['view', 'manage-reminders', 'record', 'receive-messages']), utc(at(-1, '09:00')), utc(at(120, '23:59')),
        utc(at(-40, '09:00')), utc(at(-1, '00:00'))]
    );
    for (const prescription of prescriptions) {
      await connection.execute(
        `INSERT INTO hospital_prescriptions
          (id, subject_id, upstream_ref, hospital_name, department_name, prescription_type, status,
           dispensed_status, prescribed_at, business_at, source_updated_at, valid_until, source_version)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [prescription.id, prescription.subject, `mock-${prescription.id}`, prescription.hospital, prescription.department,
          prescription.type, prescription.status, prescription.dispensed, utc(prescription.prescribed), utc(prescription.business),
          utc(at(-1, '06:20')), prescription.validUntil, prescription.version]
      );
      const [id, drugName, shortName, category, spec, doseAmount, doseUnit, doseText, frequencyCode,
        frequencyText, route, rawOrder, startOffset, endOffset, completeness, asNeeded, highRisk, fixedAllowed, manualRef] = prescription.item;
      await connection.execute(
        `INSERT INTO prescription_items
          (id, prescription_id, subject_id, drug_name, short_name, category, specification,
           dosage_amount, dosage_unit, dosage_text, frequency_code, frequency_text, route, raw_order,
           course_start, course_end, completeness, as_needed, high_risk, fixed_schedule_allowed, manual_ref, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [id, prescription.id, prescription.subject, drugName, shortName, category, spec, doseAmount, doseUnit,
          doseText, frequencyCode, frequencyText, route, rawOrder, startOffset == null ? null : date(startOffset),
          endOffset == null ? null : date(endOffset), completeness, asNeeded, highRisk, fixedAllowed, manualRef,
          prescription.status === 'active' ? 'active' : prescription.status]
      );
    }
    for (const [planId, subjectId, itemId, startDate, endDate, times] of plans) {
      const sourceVersion = prescriptions.find((entry) => entry.item[0] === itemId).version;
      await connection.execute(
        `INSERT INTO reminder_plans
          (id, subject_id, source_kind, prescription_item_id, state, timezone, start_date, end_date,
           confirmed_at, confirmed_by_user_id, source_version)
         VALUES (?, ?, 'hospital', ?, 'active', ?, ?, ?, ?, 'user-self', ?)`,
        [planId, subjectId, itemId, config.timezone, startDate, endDate, utc(at(-5, '12:00')), sourceVersion]
      );
      for (const [index, time] of times.entries()) {
        const item = prescriptions.find((entry) => entry.item[0] === itemId).item;
        await connection.execute(
          `INSERT INTO reminder_plan_schedules
            (plan_id, revision, sequence_no, local_time, dose_amount, dose_unit)
           VALUES (?, 1, ?, ?, ?, ?)`,
          [planId, index + 1, `${time}:00`, item[5], item[6]]
        );
      }
      await generateInstancesForPlan(connection, planId, { fromDate: date(-29), toDate: date(35) });
    }
    await connection.execute(
      `INSERT INTO personal_reminders
        (id, subject_id, drug_name, dose_amount, dose_unit, dose_mode, instructions,
         source_confirmed, status, created_by_user_id)
       VALUES ('personal-demo-self', 'self', '维生素D滴剂（虚构自述）', 1, '滴', 'same',
               '用户自述：按所持说明核对', TRUE, 'active', 'user-self')`
    );
    await connection.execute(
      `INSERT INTO reminder_plans
        (id, subject_id, source_kind, personal_reminder_id, state, timezone, start_date, end_date,
         confirmed_at, confirmed_by_user_id, source_version)
       VALUES ('plan-personal-demo-self', 'self', 'personal', 'personal-demo-self', 'active', ?, ?, ?, ?, 'user-self', 'user-statement-v1')`,
      [config.timezone, date(-5), date(20), utc(at(-5, '12:00'))]
    );
    await connection.execute(
      `INSERT INTO reminder_plan_schedules
        (plan_id, revision, sequence_no, local_time, dose_amount, dose_unit)
       VALUES ('plan-personal-demo-self', 1, 1, '17:00:00', 1, '滴')`
    );
    await generateInstancesForPlan(connection, 'plan-personal-demo-self', { fromDate: date(-5), toDate: date(20) });

    const [past] = await connection.execute(
      `SELECT i.id, i.subject_id AS subjectId, i.original_scheduled_at AS scheduledAt,
              s.owner_user_id AS ownerUserId
         FROM reminder_instances i JOIN service_subjects s ON s.id = i.subject_id
        WHERE i.original_scheduled_at < ? ORDER BY i.original_scheduled_at`,
      [utc(localNow.startOf('day'))]
    );
    for (const [index, instance] of past.entries()) {
      if (index % 5 === 0) {
        await connection.execute("UPDATE reminder_instances SET state = 'unrecorded' WHERE id = ?", [instance.id]);
        continue;
      }
      const action = index % 11 === 0 ? 'skipped' : 'taken';
      const actor = instance.subjectId === 'mother' && index % 3 === 0 ? 'user-self' : instance.ownerUserId;
      await connection.execute(
        `UPDATE reminder_instances SET state = ?, acted_at = DATE_ADD(original_scheduled_at, INTERVAL 5 MINUTE) WHERE id = ?`,
        [action, instance.id]
      );
      await connection.execute(
        `INSERT INTO reminder_actions
          (id, idempotency_key, instance_id, subject_id, actor_user_id, action_type, result_state, acted_at, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?, DATE_ADD(?, INTERVAL 5 MINUTE), ?)`,
        [`seed-action-${randomUUID()}`, `seed-${instance.id}`, instance.id, instance.subjectId, actor, action, action,
          instance.scheduledAt, JSON.stringify({ seeded: true, factNotice: '仅记录用户操作，不能证明药物实际服下' })]
      );
    }
    await refreshDueStates(connection);
    await enqueueUpcomingMessages(connection);
    const [outboxes] = await connection.execute(
      `SELECT id FROM message_outbox WHERE state = 'pending' ORDER BY next_attempt_at LIMIT 1`
    );
    if (outboxes[0]) {
      await connection.execute(
        `UPDATE message_outbox SET simulate_outcome = 'always-fail', next_attempt_at = UTC_TIMESTAMP(3) WHERE id = ?`,
        [outboxes[0].id]
      );
    }
  });
  console.log(`seeded ${config.db.database} with fictional data at ${localNow.toISO()}`);
} finally {
  await closePool();
}
