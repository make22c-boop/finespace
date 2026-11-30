const express = require('express');
const pool = require('../db/pool');
const push = require('../lib/push');

const router = express.Router();

// 프론트가 구독에 사용할 공개키(VAPID public key)를 내려준다.
router.get('/public-key', function (req, res) {
  res.json({ enabled: push.enabled, publicKey: push.publicKey });
});

// 기기 구독 등록/갱신.
// - 대표/경리: 로그인 세션의 역할로 저장 (클라이언트가 보낸 role 값은 무시)
// - 현장담당자: 로그인이 없으므로 선택한 현장(site_id)과 이름으로 저장
router.post('/subscribe', async function (req, res) {
  try {
    if (!push.enabled) return res.status(503).json({ error: 'push_disabled', message: '서버에 알림 설정이 아직 되어 있지 않습니다.' });
    const b = req.body || {};
    const sub = b.subscription || {};
    const keys = sub.keys || {};
    if (!sub.endpoint || !keys.p256dh || !keys.auth) {
      return res.status(400).json({ error: 'invalid_subscription' });
    }

    let role, site_id = '', user_name = '';
    const sessRole = req.session && req.session.role;
    if (sessRole === 'ceo' || sessRole === 'accountant') {
      role = sessRole;
      user_name = req.session.name || '';
    } else {
      role = 'manager';
      site_id = String(b.site_id || '').trim();
      user_name = String(b.name || '').trim();
      if (!site_id) return res.status(400).json({ error: 'site_required', message: '현장을 먼저 선택해주세요.' });
    }

    const now = Date.now();
    await pool.query(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, role, site_id, user_name, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$7)
       ON CONFLICT (endpoint) DO UPDATE
         SET p256dh=EXCLUDED.p256dh, auth=EXCLUDED.auth, role=EXCLUDED.role,
             site_id=EXCLUDED.site_id, user_name=EXCLUDED.user_name, updated_at=EXCLUDED.updated_at`,
      [sub.endpoint, keys.p256dh, keys.auth, role, site_id, user_name, now]
    );
    res.json({ ok: true, role });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  }
});

// 로그아웃/역할 변경 시 이 기기의 구독 정보를 서버에서 제거 (다른 사람의 알림이 계속 오는 것을 방지)
router.post('/unsubscribe', async function (req, res) {
  try {
    const endpoint = req.body && req.body.endpoint;
    if (endpoint) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'server_error' });
  }
});

module.exports = router;
