-- 4번째 업데이트: 모바일 푸시 알림(웹 푸시) 구독 정보 저장 테이블
-- 기존 Supabase 프로젝트의 SQL Editor에서 이 내용을 실행하세요. (기존 데이터는 보존됩니다)

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,          -- 기기(브라우저)별 고유 푸시 주소
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  role TEXT NOT NULL,                     -- ceo | accountant | manager
  site_id TEXT NOT NULL DEFAULT '',       -- role=manager 일 때 알림을 받을 현장
  user_name TEXT NOT NULL DEFAULT '',
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_role ON push_subscriptions(role);
CREATE INDEX IF NOT EXISTS idx_push_site ON push_subscriptions(site_id);
