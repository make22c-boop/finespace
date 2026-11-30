// 웹 푸시 알림 발송 모듈.
// 환경변수 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY 가 없으면 알림 기능만 조용히 꺼지고 앱은 정상 동작한다.
const webpush = require('web-push');
const pool = require('../db/pool');

const PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY || '';
const PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY || '';
const SUBJECT = process.env.VAPID_SUBJECT || 'mailto:admin@pinespace.local';

const enabled = !!(PUBLIC_KEY && PRIVATE_KEY);
if (enabled) {
  webpush.setVapidDetails(SUBJECT, PUBLIC_KEY, PRIVATE_KEY);
} else {
  console.warn('[push] VAPID 키가 설정되지 않아 푸시 알림이 비활성화되어 있습니다.');
}

function won(n) {
  return Number(n || 0).toLocaleString('ko-KR') + '원';
}

// 요청 한 건을 알림 문구에 쓰기 좋은 한 줄로 요약
function summary(r) {
  const who = r.request_type === 'labor' ? ('노무비 ' + (r.worker_name || '')) : (r.vendor_name || r.description || '');
  return '[' + r.site_name + '] ' + who.trim() + ' ' + won(r.amount);
}

async function sendToRows(rows, payload) {
  if (!enabled || !rows.length) return;
  const body = JSON.stringify(payload);
  await Promise.all(rows.map(async function (row) {
    try {
      await webpush.sendNotification(
        { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
        body,
        { TTL: 60 * 60 * 24, urgency: 'high' }
      );
    } catch (err) {
      // 404/410: 앱을 지웠거나 알림을 해지한 기기 → 구독 정보 정리
      if (err && (err.statusCode === 404 || err.statusCode === 410)) {
        await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint]).catch(function () {});
      } else {
        console.error('[push] 발송 실패:', err && (err.statusCode || err.message));
      }
    }
  }));
}

// 역할(ceo/accountant)에게 발송
async function notifyRole(role, title, body, requestId) {
  if (!enabled) return;
  try {
    const { rows } = await pool.query('SELECT * FROM push_subscriptions WHERE role = $1', [role]);
    await sendToRows(rows, { title, body, tag: requestId ? 'req-' + requestId : undefined, url: '/' });
  } catch (err) {
    console.error('[push] notifyRole 오류:', err);
  }
}

// 특정 현장의 현장담당자 기기들에게 발송
async function notifySite(siteId, title, body, requestId) {
  if (!enabled || !siteId) return;
  try {
    const { rows } = await pool.query(
      "SELECT * FROM push_subscriptions WHERE role = 'manager' AND site_id = $1", [siteId]);
    await sendToRows(rows, { title, body, tag: requestId ? 'req-' + requestId : undefined, url: '/' });
  } catch (err) {
    console.error('[push] notifySite 오류:', err);
  }
}

module.exports = { enabled, publicKey: PUBLIC_KEY, summary, notifyRole, notifySite };
