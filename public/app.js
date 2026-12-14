(function () {
  'use strict';

  // ---------- DOM helper ----------
  function h(tag, attrs, children) {
    var el = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined) return;
      if (k === 'class') { el.className = v; }
      else if (k === 'style') { el.style.cssText = v; }
      else if (k.indexOf('on') === 0 && typeof v === 'function') { el[k] = v; }
      else if (k === 'checked' || k === 'disabled' || k === 'value') { el[k] = v; }
      else { el.setAttribute(k, v); }
    });
    (children || []).forEach(function (c) {
      if (c === null || c === undefined) return;
      if (typeof c === 'string' || typeof c === 'number') { el.appendChild(document.createTextNode(String(c))); }
      else { el.appendChild(c); }
    });
    return el;
  }

  // ---------- API ----------
  function api(method, url, body) {
    var opts = { method: method, credentials: 'include', headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(url, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.message || data.error || ('요청 실패 (' + res.status + ')'));
          err.code = data.error;
          err.status = res.status;
          throw err;
        }
        return data;
      });
    });
  }

  // 첨부파일이 PDF인지 (URL 확장자로 판단)
  function isPdfUrl(url) { return /\.pdf(\?|#|$)/i.test(String(url || '')); }

  // 휴대폰 사진은 한 장에 5~10MB라 현장(LTE)에서 업로드가 오래 걸리거나 실패할 수 있음
  // → 업로드 전에 긴 변 2000px / JPEG 품질 0.8 로 줄여서 올린다. (실패하면 원본 그대로 업로드)
  function compressImage(file) {
    return new Promise(function (resolve) {
      try {
        if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type) || file.size < 1.5 * 1024 * 1024) { resolve(file); return; }
        var objUrl = URL.createObjectURL(file);
        var img = new Image();
        img.onload = function () {
          try {
            var MAX = 2000;
            var w = img.naturalWidth, hgt = img.naturalHeight;
            var scale = Math.min(1, MAX / Math.max(w, hgt));
            var canvas = document.createElement('canvas');
            canvas.width = Math.round(w * scale); canvas.height = Math.round(hgt * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            URL.revokeObjectURL(objUrl);
            canvas.toBlob(function (blob) {
              if (!blob || blob.size >= file.size) { resolve(file); return; }
              var name = (file.name || 'photo').replace(/\.[^.]+$/, '') + '.jpg';
              try { resolve(new File([blob], name, { type: 'image/jpeg' })); }
              catch (e) { blob.name = name; resolve(blob); }
            }, 'image/jpeg', 0.8);
          } catch (e) { URL.revokeObjectURL(objUrl); resolve(file); }
        };
        img.onerror = function () { URL.revokeObjectURL(objUrl); resolve(file); };
        img.src = objUrl;
      } catch (e) { resolve(file); }
    });
  }

  function uploadPhoto(file) {
    return compressImage(file).then(function (f) {
      var fd = new FormData();
      fd.append('photo', f, f.name || file.name || 'photo.jpg');
      return fetch('/api/upload', { method: 'POST', credentials: 'include', body: fd });
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) throw new Error(data.message || ('업로드 실패 (' + res.status + ')'));
        return data.url;
      });
    });
  }

  // 첨부 미리보기/목록에서 PDF는 이미지 대신 문서 아이콘 타일로 보여준다
  function attachmentTile(url, cls, onImgClick) {
    if (isPdfUrl(url)) {
      return h('a', { class: cls + ' attach-pdf', href: url, target: '_blank', rel: 'noopener' }, ['📄', h('span', {}, ['PDF'])]);
    }
    return h('img', { class: cls, src: url, alt: '증빙 사진', onclick: onImgClick || null }, []);
  }

  // ---------- formatting ----------
  function won(n) { return Number(n || 0).toLocaleString('ko-KR') + '원'; }
  function fmtDate(ts) {
    if (!ts || Number(ts) === 0) return '';
    var d = new Date(Number(ts));
    return d.getFullYear() + '.' + String(d.getMonth() + 1).padStart(2, '0') + '.' + String(d.getDate()).padStart(2, '0')
      + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  }
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  // 금액 입력칸: 화면에는 천단위 콤마를 넣어 보여주고, 내부 값(draft.amount)은 숫자만 저장한다.
  function fmtAmountDisplay(raw) {
    return raw ? Number(raw).toLocaleString('ko-KR') : '';
  }
  function amountInputAttrs(getVal, setVal) {
    return {
      type: 'text', inputmode: 'numeric', placeholder: '숫자만 입력', value: fmtAmountDisplay(getVal()),
      oninput: function (e) {
        var raw = e.target.value.replace(/[^0-9]/g, '');
        setVal(raw);
        e.target.value = fmtAmountDisplay(raw);
      },
    };
  }
  var STATUS_LABEL = { pending: '대기중', approved: '승인됨', rejected: '반려됨', paid: '지급완료', revision_requested: '보완요청' };
  var STATUS_BADGE = { pending: 'badge-pending', approved: 'badge-approved', rejected: 'badge-rejected', paid: 'badge-paid', revision_requested: 'badge-revision' };

  // 주민등록번호를 화면에 표시할 때는 뒷자리를 가리고 일부만 보여준다 (인쇄용 지출결의서 제외)
  function maskIdNo(idNo) {
    if (!idNo) return '';
    var digits = String(idNo).replace(/[^0-9]/g, '');
    if (digits.length < 7) return idNo;
    return digits.slice(0, 6) + '-' + digits.slice(6, 7) + '******';
  }

  // ---------- state ----------
  var STATE = {
    me: { role: null, name: null },
    sites: [],
    vendors: [],
    requests: [],
    view: 'ROLE_SELECT', // ROLE_SELECT | MANAGER | CEO_LOGIN | CEO_DASHBOARD | ACCOUNTANT_LOGIN | ACCOUNTANT_DASHBOARD
    ceoTab: 'pending', // pending | all | urgentAudit
    accTab: 'toPay', // toPay | paid
    manager: { siteId: null, siteName: '', name: '' },
    loading: false,
  };

  try {
    var saved = JSON.parse(localStorage.getItem('psx_manager') || 'null');
    if (saved) { STATE.manager.name = saved.name || ''; STATE.manager.siteId = saved.siteId || null; STATE.manager.siteName = saved.siteName || ''; }
  } catch (e) {}

  function saveManagerLocal() {
    try { localStorage.setItem('psx_manager', JSON.stringify(STATE.manager)); } catch (e) {}
  }

  function toast(msg) {
    var t = h('div', { class: 'toast' }, [msg]);
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  function refreshAll() {
    return Promise.all([
      api('GET', '/api/sites').then(function (d) { STATE.sites = d; }),
      api('GET', '/api/vendors').then(function (d) { STATE.vendors = d; }),
      api('GET', '/api/requests').then(function (d) { STATE.requests = d; }),
    ]);
  }

  // 사용자가 화면을 조작 중일 때는(입력, 클릭, 체크박스, 폼 토글 등) 자동 새로고침으로
  // 화면을 통째로 다시 그리지 않음 — 그렇게 하면 입력 중이던 내용/한글 조합/열어둔 폼이
  // 사라져버림. 최근에 사용자가 뭔가를 조작했다면 잠시 자동 재렌더를 미룬다.
  var lastInteractionAt = 0;
  ['input', 'click', 'change', 'keydown', 'focus'].forEach(function (evt) {
    document.addEventListener(evt, function (e) {
      if (app.contains(e.target)) { lastInteractionAt = Date.now(); }
    }, true);
  });
  function recentlyInteracting() {
    return (Date.now() - lastInteractionAt) < 5000;
  }

  // 위 5초 창(recentlyInteracting)만으로는 부족한 경우가 있음 — 예를 들어 사진을 찍으러
  // 카메라 앱으로 나갔다가 돌아오거나, 한참 생각하다 입력을 이어가는 경우 5초가 넘게
  // 지나버림. 그래서 "현재 화면에 저장 안 된 입력 내용이 남아있는지" 자체를 검사해서,
  // 내용이 남아있으면 시간에 상관없이 자동 새로고침으로 화면을 덮어쓰지 않도록 한다.
  // 각 화면(폼)은 자신이 그려질 때 unsavedCheckers 배열에 자기 상태를 검사하는 함수를
  // 등록하고, render()가 다시 호출될 때마다 배열은 초기화된다.
  var unsavedCheckers = [];
  function hasUnsavedFormContent() {
    try {
      return unsavedCheckers.some(function (fn) {
        try { return !!fn(); } catch (e) { return false; }
      });
    } catch (e) { return false; }
  }

  var pollTimer = null;
  function startPolling() {
    if (pollTimer) return;
    pollTimer = setInterval(function () {
      refreshAll().then(function () {
        if (!recentlyInteracting() && !hasUnsavedFormContent()) { render(); }
      }).catch(function () {});
    }, 6000);
  }

  // ---------- 푸시 알림 (웹 푸시) ----------
  var PUSH = {
    supported: ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window),
    isIOS: /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1),
    standalone: (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true,
    subscribed: false,
    busy: false,
    serverEnabled: true,
    syncedKey: '',
    error: '',
  };

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('/sw.js').catch(function () {});
    });
  }

  function urlBase64ToUint8Array(base64String) {
    var padding = '='.repeat((4 - base64String.length % 4) % 4);
    var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(base64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  // 이 기기가 어떤 역할/현장으로 알림을 받을지 식별하는 값 (바뀌면 서버에 다시 등록)
  function pushIdentityKey() {
    if (STATE.me.role === 'ceo' || STATE.me.role === 'accountant') return STATE.me.role;
    if (STATE.view === 'MANAGER' && STATE.manager.siteId) return 'manager:' + STATE.manager.siteId + ':' + STATE.manager.name;
    return '';
  }

  function pushRegisterOnServer(sub) {
    return api('POST', '/api/push/subscribe', {
      subscription: sub.toJSON(),
      site_id: STATE.manager.siteId || '',
      name: STATE.me.role ? STATE.me.name : STATE.manager.name,
    });
  }

  // 구독을 만들고(없으면) 서버에 등록. 권한이 이미 허용된 상태에서만 호출.
  function pushEnsureSubscribed() {
    PUSH.busy = true;
    return api('GET', '/api/push/public-key').then(function (info) {
      PUSH.serverEnabled = !!info.enabled;
      if (!info.enabled) throw new Error('서버에 알림 설정이 아직 되어 있지 않습니다.');
      return navigator.serviceWorker.register('/sw.js').then(function () { return navigator.serviceWorker.ready; }).then(function (reg) {
        return reg.pushManager.getSubscription().then(function (existing) {
          if (existing) return existing;
          return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(info.publicKey) });
        }).catch(function () {
          // 이전 키로 만든 구독이 남아있어 실패한 경우 정리 후 재구독
          return reg.pushManager.getSubscription().then(function (old) { return old ? old.unsubscribe() : null; }).then(function () {
            return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(info.publicKey) });
          });
        });
      });
    }).then(function (sub) {
      return pushRegisterOnServer(sub).then(function () { PUSH.subscribed = true; PUSH.error = ''; });
    }).catch(function (err) {
      PUSH.subscribed = false;
      PUSH.error = err.message || '알림 설정에 실패했습니다.';
    }).then(function () {
      PUSH.busy = false;
      updatePushBanner();
    });
  }

  // 이미 허용된 기기는 화면이 그려질 때 자동으로 현재 역할/현장 기준으로 서버 등록을 갱신
  function pushUserOff() { try { return localStorage.getItem('psx_push_off') === '1'; } catch (e) { return false; } }
  function pushSetUserOff(v) { try { if (v) localStorage.setItem('psx_push_off', '1'); else localStorage.removeItem('psx_push_off'); } catch (e) {} }

  function pushAutoSync() {
    if (!PUSH.supported || Notification.permission !== 'granted' || PUSH.busy || pushUserOff()) return;
    var key = pushIdentityKey();
    if (!key || key === PUSH.syncedKey) return;
    PUSH.syncedKey = key;
    pushEnsureSubscribed();
  }

  function pushEnable() {
    if (PUSH.busy) return;
    pushSetUserOff(false);
    // 권한 요청은 사용자의 클릭 직후 바로 호출해야 iOS에서 팝업이 뜸
    var p = Notification.requestPermission();
    PUSH.busy = true;
    updatePushBanner();
    Promise.resolve(p).then(function (perm) {
      PUSH.busy = false;
      if (perm === 'granted') {
        PUSH.syncedKey = pushIdentityKey();
        return pushEnsureSubscribed().then(function () {
          if (PUSH.subscribed) toast('알림이 켜졌습니다.');
        });
      }
      updatePushBanner();
    });
  }

  function pushDisable() {
    pushSetUserOff(true); // 사용자가 직접 끈 경우, 자동으로 다시 켜지지 않게 기억
    return navigator.serviceWorker.getRegistration('/').then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      if (!sub) return null;
      var endpoint = sub.endpoint;
      return sub.unsubscribe().then(function () {
        return api('POST', '/api/push/unsubscribe', { endpoint: endpoint });
      });
    }).catch(function () {}).then(function () {
      PUSH.subscribed = false;
      PUSH.syncedKey = '';
      updatePushBanner();
    });
  }

  // 로그아웃할 때 이 기기를 서버 알림 대상에서 빼서, 다른 사람 알림이 계속 오지 않게 함
  function pushDetach() {
    PUSH.syncedKey = '';
    if (!PUSH.supported) return Promise.resolve();
    return navigator.serviceWorker.getRegistration('/').then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      if (!sub) return null;
      return api('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint });
    }).catch(function () {});
  }

  function openPushGuide(mode) {
    var steps;
    if (mode === 'denied') {
      steps = PUSH.isIOS
        ? ['아이폰 "설정" 앱 열기', '"알림" → "지출결의" 선택', '"알림 허용"을 켜기']
        : ['휴대폰 "설정" → "앱" → "지출결의"(또는 Chrome) 선택', '"알림"을 허용으로 변경', '이 화면으로 돌아와 새로고침'];
    } else {
      steps = [
        '아이폰은 iOS 16.4 이상이어야 합니다. (설정 → 일반 → 정보에서 확인)',
        '"사파리(Safari)"로 이 주소를 엽니다. (카톡/크롬 안에서 열었다면 주소를 복사해 사파리에서 열기)',
        '화면 아래 가운데 공유 버튼(네모에 화살표)을 누르고 "홈 화면에 추가"를 선택 → "추가"',
        '홈 화면에 생긴 "지출결의" 아이콘으로 앱을 엽니다. (사파리가 아니라 이 아이콘으로 열어야 합니다)',
        '화면 위쪽의 "알림 켜기"를 누르고 "허용"을 선택합니다.',
      ];
    }
    var overlay = h('div', { class: 'push-guide-overlay', onclick: function (e) { if (e.target === overlay) overlay.remove(); } }, [
      h('div', { class: 'push-guide' }, [
        h('h3', {}, [mode === 'denied' ? '알림 허용 방법' : '아이폰에서 알림 받는 방법']),
        h('ol', {}, steps.map(function (t) { return h('li', {}, [t]); })),
        h('button', { class: 'btn btn-secondary', style: 'width:100%;margin-top:12px;', onclick: function () { overlay.remove(); } }, ['닫기']),
      ]),
    ]);
    document.body.appendChild(overlay);
  }

  function buildPushBanner() {
    var wrap = h('div', { id: 'pushBanner', class: 'push-banner' }, []);
    if (!PUSH.supported) {
      if (PUSH.isIOS && !PUSH.standalone) {
        wrap.classList.add('warn');
        wrap.appendChild(h('div', { class: 'push-text' }, ['📱 아이폰은 "홈 화면에 추가"를 해야 알림을 받을 수 있어요.']));
        wrap.appendChild(h('button', { class: 'push-btn', onclick: function () { openPushGuide('ios'); } }, ['방법 보기']));
      } else {
        wrap.classList.add('muted');
        wrap.appendChild(h('div', { class: 'push-text' }, ['이 브라우저는 알림을 지원하지 않습니다.']));
      }
      return wrap;
    }
    if (Notification.permission === 'denied') {
      wrap.classList.add('warn');
      wrap.appendChild(h('div', { class: 'push-text' }, ['🔕 알림이 차단되어 있어요.']));
      wrap.appendChild(h('button', { class: 'push-btn', onclick: function () { openPushGuide('denied'); } }, ['허용 방법']));
      return wrap;
    }
    if (Notification.permission === 'granted' && PUSH.subscribed) {
      wrap.classList.add('ok');
      wrap.appendChild(h('div', { class: 'push-text' }, ['🔔 알림 켜짐']));
      wrap.appendChild(h('button', { class: 'push-link', onclick: function () { pushDisable(); } }, ['끄기']));
      return wrap;
    }
    if (PUSH.error) {
      wrap.classList.add('warn');
      wrap.appendChild(h('div', { class: 'push-text' }, ['알림 설정 실패: ' + PUSH.error]));
      wrap.appendChild(h('button', { class: 'push-btn', onclick: function () { PUSH.error = ''; pushEnable(); } }, ['다시 시도']));
      return wrap;
    }
    wrap.appendChild(h('div', { class: 'push-text' }, ['🔔 새 요청·승인 소식을 폰 알림으로 받아보세요.']));
    wrap.appendChild(h('button', { class: 'push-btn', disabled: PUSH.busy, onclick: pushEnable }, [PUSH.busy ? '설정 중…' : '알림 켜기']));
    return wrap;
  }

  function updatePushBanner() {
    var old = document.getElementById('pushBanner');
    if (old && old.parentNode) old.parentNode.replaceChild(buildPushBanner(), old);
  }

  // 화면(topbar) 바로 아래에 알림 배너를 끼워 넣는다
  function attachPushBanner(root) {
    var top = root.firstChild;
    var banner = buildPushBanner();
    if (top && top.nextSibling) root.insertBefore(banner, top.nextSibling);
    else root.appendChild(banner);
    pushAutoSync();
  }

  // ---------- root render ----------
  var app = document.getElementById('app');

  function render() {
    unsavedCheckers = [];
    app.innerHTML = '';
    if (STATE.view === 'ROLE_SELECT') { app.appendChild(viewRoleSelect()); return; }
    if (STATE.view === 'MANAGER') {
      var mv = viewManager();
      app.appendChild(mv);
      if (STATE.manager.siteId) attachPushBanner(mv);
      return;
    }
    if (STATE.view === 'CEO_LOGIN') { app.appendChild(viewLogin('ceo', '대표', '0001 (변경됨일 수 있음)')); return; }
    if (STATE.view === 'CEO_DASHBOARD') { var cv = viewCeoDashboard(); app.appendChild(cv); attachPushBanner(cv); return; }
    if (STATE.view === 'ACCOUNTANT_LOGIN') { app.appendChild(viewLogin('accountant', '경리', '1000 (변경됨일 수 있음)')); return; }
    if (STATE.view === 'ACCOUNTANT_DASHBOARD') { var av = viewAccountantDashboard(); app.appendChild(av); attachPushBanner(av); return; }
  }

  function topbar(title, sub, onBack) {
    var right = null;
    if (STATE.me.role) {
      right = h('button', { onclick: function () {
        pushDetach().then(function () { return api('POST', '/api/auth/logout'); }).then(function () {
          STATE.me = { role: null, name: null };
          STATE.view = 'ROLE_SELECT';
          render();
        });
      } }, ['로그아웃']);
    } else if (onBack) {
      right = h('button', { onclick: onBack }, ['← 뒤로']);
    }
    return h('div', { class: 'topbar' }, [
      h('div', {}, [
        h('h1', {}, [title]),
        sub ? h('div', { class: 'sub' }, [sub]) : null,
      ]),
      right,
    ]);
  }

  // ---------- ROLE SELECT ----------
  function viewRoleSelect() {
    var wrap = h('div', {}, [
      topbar('파인스페이스 지출결의', '역할을 선택해주세요'),
      h('div', { class: 'container' }, [
        h('div', { class: 'role-grid' }, [
          h('div', { class: 'role-card', onclick: function () { STATE.view = 'MANAGER'; render(); } }, [
            h('div', { class: 'emoji' }, ['🏗️']),
            h('div', {}, [
              h('div', { class: 'title' }, ['현장담당자']),
              h('div', { class: 'desc' }, ['지출요청을 제출합니다']),
            ]),
          ]),
          h('div', { class: 'role-card', onclick: function () { STATE.view = 'CEO_LOGIN'; render(); } }, [
            h('div', { class: 'emoji' }, ['✅']),
            h('div', {}, [
              h('div', { class: 'title' }, ['대표']),
              h('div', { class: 'desc' }, ['지출요청을 승인/반려합니다']),
            ]),
          ]),
          h('div', { class: 'role-card', onclick: function () { STATE.view = 'ACCOUNTANT_LOGIN'; render(); } }, [
            h('div', { class: 'emoji' }, ['💳']),
            h('div', {}, [
              h('div', { class: 'title' }, ['경리']),
              h('div', { class: 'desc' }, ['승인된 건을 지급 처리합니다']),
            ]),
          ]),
        ]),
      ]),
    ]);
    return wrap;
  }

  // ---------- LOGIN ----------
  function viewLogin(role, label, hint) {
    var pwVal = '';
    var errMsg = '';
    var wrap = h('div', {}, [
      topbar(label + ' 로그인', null, function () { STATE.view = 'ROLE_SELECT'; render(); }),
      h('div', { class: 'container' }, []),
    ]);
    var container = wrap.querySelector('.container');

    function submit() {
      api('POST', '/api/auth/login', { role: role, password: pwVal }).then(function (data) {
        STATE.me = { role: data.role, name: data.name };
        STATE.view = role === 'ceo' ? 'CEO_DASHBOARD' : 'ACCOUNTANT_DASHBOARD';
        STATE.loading = true;
        render();
        refreshAll().then(function () { STATE.loading = false; render(); startPolling(); });
      }).catch(function (err) {
        errMsg = err.message || '로그인 실패';
        rerenderForm();
      });
    }

    function rerenderForm() {
      var old = container.querySelector('.login-form');
      var box = h('div', { class: 'card login-form' }, [
        h('label', {}, ['비밀번호']),
        h('input', {
          type: 'password', autocomplete: 'off', placeholder: '비밀번호 입력',
          oninput: function (e) { pwVal = e.target.value; },
          onkeydown: function (e) { if (e.key === 'Enter') submit(); },
        }, []),
        errMsg ? h('div', { class: 'field-hint', style: 'color:#dc2626;' }, [errMsg]) : null,
        h('button', { class: 'btn btn-primary', onclick: submit }, ['로그인']),
      ]);
      if (old) old.replaceWith(box); else container.appendChild(box);
    }
    rerenderForm();
    return wrap;
  }

  // ---------- MANAGER ----------
  function viewManager() {
    if (!STATE.manager.siteId) {
      return viewManagerSetup();
    }
    return viewManagerHome();
  }

  function viewManagerSetup() {
    var nameVal = STATE.manager.name;
    var newSiteName = '';
    var showNewSite = false;
    var siteFilterText = '';
    var showClosedSites = false;

    unsavedCheckers.push(function () {
      return !!(nameVal && nameVal.trim()) || !!(showNewSite && newSiteName && newSiteName.trim());
    });

    var wrap = h('div', {}, [
      topbar('현장담당자', '현장과 이름을 선택해주세요', function () { STATE.view = 'ROLE_SELECT'; render(); }),
      h('div', { class: 'container' }, []),
    ]);
    var container = wrap.querySelector('.container');

    function drawBody() {
      container.innerHTML = '';

      container.appendChild(h('label', {}, ['담당자 이름']));
      container.appendChild(h('input', {
        type: 'text', placeholder: '이름 입력', value: nameVal,
        oninput: function (e) { nameVal = e.target.value; },
      }, []));

      container.appendChild(h('label', {}, ['현장 선택']));
      container.appendChild(h('input', {
        type: 'text', placeholder: '현장 이름 검색', value: siteFilterText, autocomplete: 'off',
        oninput: function (e) { siteFilterText = e.target.value; renderSiteChips(); },
      }, []));
      var siteChips = h('div', { class: 'chip-row' }, []);
      container.appendChild(siteChips);

      function renderSiteChips() {
        siteChips.innerHTML = '';
        var q = siteFilterText.trim().toLowerCase();
        var list = STATE.sites.filter(function (s) {
          if (!showClosedSites && s.active === false) return false;
          if (!q) return true;
          return (s.name || '').toLowerCase().indexOf(q) !== -1;
        });
        if (!list.length) {
          siteChips.appendChild(h('div', { class: 'field-hint' }, [q ? '검색 결과가 없습니다.' : '표시할 현장이 없습니다.']));
        }
        list.forEach(function (s) {
          siteChips.appendChild(h('div', {
            class: 'chip' + (STATE.manager.siteId === s.id ? ' active' : '') + (s.active === false ? ' inactive' : ''),
            onclick: function () { STATE.manager.siteId = s.id; STATE.manager.siteName = s.name; drawBody(); },
          }, [s.name + (s.active === false ? ' (종료됨)' : '')]));
        });
      }
      renderSiteChips();

      container.appendChild(h('button', {
        class: 'btn btn-secondary btn-sm', style: 'margin-top:8px;',
        onclick: function () { showClosedSites = !showClosedSites; renderSiteChips(); },
      }, [showClosedSites ? '종료된 현장 숨기기' : '종료된 현장도 보기']));

      if (!STATE.sites.length) {
        container.appendChild(h('div', { class: 'field-hint' }, ['등록된 현장이 없습니다. 아래에서 새로 추가해주세요.']));
      }

      container.appendChild(h('button', {
        class: 'btn btn-secondary', style: 'margin-top:12px;',
        onclick: function () { showNewSite = !showNewSite; drawBody(); },
      }, [showNewSite ? '취소' : '+ 새 현장 추가']));

      if (showNewSite) {
        container.appendChild(h('div', { class: 'card', style: 'margin-top:10px;' }, [
          h('label', {}, ['새 현장 이름']),
          h('input', {
            type: 'text', placeholder: '예: OO아파트 신축현장', value: newSiteName,
            oninput: function (e) { newSiteName = e.target.value; },
          }, []),
          h('button', {
            class: 'btn btn-primary', onclick: function () {
              var n = newSiteName.trim();
              if (!n) { toast('현장 이름을 입력해주세요.'); return; }
              api('POST', '/api/sites', { name: n, manager: nameVal }).then(function (site) {
                STATE.sites.unshift(site);
                STATE.manager.siteId = site.id;
                STATE.manager.siteName = site.name;
                showNewSite = false;
                drawBody();
              }).catch(function (err) { toast(err.message); });
            },
          }, ['현장 추가']),
        ]));
      }

      container.appendChild(h('button', {
        class: 'btn btn-primary', style: 'margin-top:20px;',
        onclick: function () {
          if (!nameVal.trim()) { toast('이름을 입력해주세요.'); return; }
          if (!STATE.manager.siteId) { toast('현장을 선택해주세요.'); return; }
          STATE.manager.name = nameVal.trim();
          saveManagerLocal();
          STATE.loading = true;
          render();
          refreshAll().then(function () { STATE.loading = false; render(); startPolling(); });
        },
      }, ['확인']));
    }

    drawBody();
    return wrap;
  }

  function viewManagerHome() {
    var draft = {
      editingId: null, requestType: 'expense', date: todayStr(), vendorId: null, vendorName: '',
      amount: '', description: '', memo: '', photoUrls: [], isUrgent: false, urgentReason: '',
      workerName: '', workerIdNo: '', workerBank: '', workerAccount: '', workDates: [],
    };
    var showNewVendor = false;
    var newVendor = { name: '', bank: '', account: '', contact: '', bizNo: '', memo: '' };
    var uploading = false;

    function resetDraft() {
      draft.editingId = null;
      draft.requestType = 'expense';
      draft.date = todayStr(); draft.vendorId = null; draft.vendorName = ''; draft.amount = '';
      draft.description = ''; draft.memo = ''; draft.photoUrls = []; draft.isUrgent = false; draft.urgentReason = '';
      draft.workerName = ''; draft.workerIdNo = ''; draft.workerBank = ''; draft.workerAccount = ''; draft.workDates = [];
    }

    function startEdit(row) {
      draft.editingId = row.id;
      draft.requestType = row.request_type === 'labor' ? 'labor' : 'expense';
      draft.date = row.date;
      draft.vendorId = row.vendor_id;
      draft.vendorName = row.vendor_name || '';
      draft.amount = String(row.amount);
      draft.description = row.description || '';
      draft.memo = row.memo || '';
      draft.photoUrls = Array.isArray(row.photo_urls) && row.photo_urls.length ? row.photo_urls.slice() : (row.photo_url ? [row.photo_url] : []);
      draft.isUrgent = false;
      draft.urgentReason = '';
      draft.workerName = row.worker_name || '';
      draft.workerIdNo = row.worker_id_no || '';
      draft.workerBank = row.worker_bank || '';
      draft.workerAccount = row.worker_account || '';
      draft.workDates = Array.isArray(row.work_dates) ? row.work_dates.slice() : [];
      toast('수정 모드입니다. 내용을 고친 후 "수정 완료"를 눌러주세요.');
      drawAll();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    unsavedCheckers.push(function () {
      return !!(draft.editingId || (draft.vendorName && draft.vendorName.trim()) ||
        (draft.amount !== '' && draft.amount !== null && String(draft.amount).trim()) ||
        (draft.description && draft.description.trim()) || (draft.memo && draft.memo.trim()) ||
        (draft.photoUrls && draft.photoUrls.length) || (draft.urgentReason && draft.urgentReason.trim()) ||
        (draft.workerName && draft.workerName.trim()) || (draft.workerIdNo && draft.workerIdNo.trim()) ||
        (draft.workDates && draft.workDates.length) ||
        (showNewVendor && newVendor.name && newVendor.name.trim()));
    });

    var wrap = h('div', {}, [
      topbar('현장담당자 · ' + STATE.manager.name, STATE.manager.siteName, function () {
        STATE.manager = { siteId: null, siteName: '', name: STATE.manager.name };
        saveManagerLocal();
        render();
      }),
      h('div', { class: 'container' }, []),
    ]);
    var container = wrap.querySelector('.container');

    function myRequests() {
      return STATE.requests.filter(function (r) { return r.site_id === STATE.manager.siteId; });
    }

    function drawStats() {
      var mine = myRequests();
      var pending = mine.filter(function (r) { return r.status === 'pending'; }).length;
      var approved = mine.filter(function (r) { return r.status === 'approved' || r.status === 'paid'; }).length;
      var urgent = mine.filter(function (r) { return r.is_urgent; }).length;
      return h('div', { class: 'quick-stats' }, [
        h('div', { class: 'stat-box pending' }, [h('div', { class: 'num' }, [pending]), h('div', { class: 'label' }, ['대기중'])]),
        h('div', { class: 'stat-box approved' }, [h('div', { class: 'num' }, [approved]), h('div', { class: 'label' }, ['승인/지급'])]),
        h('div', { class: 'stat-box urgent' }, [h('div', { class: 'num' }, [urgent]), h('div', { class: 'label' }, ['초긴급'])]),
      ]);
    }

    function drawForm() {
      var box = h('div', { class: 'card' }, []);

      var typeTabs = h('div', { class: 'tabs form-type-tabs' }, []);
      [['expense', '지출요청'], ['labor', '노무비 처리']].forEach(function (t) {
        typeTabs.appendChild(h('div', {
          class: 'tab' + (draft.requestType === t[0] ? ' active' : '') + (draft.editingId ? ' disabled' : ''),
          onclick: function () {
            if (draft.editingId) return; // 수정 중에는 구분(지출요청/노무비)을 바꿀 수 없음
            draft.requestType = t[0];
            drawAll();
          },
        }, [t[1]]));
      });
      box.appendChild(typeTabs);
      if (draft.editingId) {
        box.appendChild(h('div', { class: 'field-hint' }, ['수정 중에는 구분을 바꿀 수 없습니다.']));
      }

      box.appendChild(h('label', {}, ['날짜']));
      box.appendChild(h('input', { type: 'date', value: draft.date, oninput: function (e) { draft.date = e.target.value; } }, []));

      if (draft.requestType === 'expense') {
        box.appendChild(h('label', {}, ['거래처 (직접 입력하거나 아래 목록에서 선택)']));
        box.appendChild(h('input', {
          type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false',
          placeholder: '예: 대한철강, OO주유소', value: draft.vendorName,
          oninput: function (e) { draft.vendorName = e.target.value; draft.vendorId = null; },
        }, []));
        if (STATE.vendors.length) {
          var vchips = h('div', { class: 'chip-row' }, []);
          STATE.vendors.forEach(function (v) {
            vchips.appendChild(h('div', {
              class: 'chip' + (draft.vendorId === v.id ? ' active' : ''),
              onclick: function () {
                draft.vendorId = v.id; draft.vendorName = v.name;
                var input = box.querySelector('input[type=text]');
                if (input) input.value = v.name;
                vchips.querySelectorAll('.chip').forEach(function (c) { c.classList.remove('active'); });
                this.classList.add('active');
              },
            }, [v.name]));
          });
          box.appendChild(vchips);
        }
        box.appendChild(h('button', {
          class: 'btn btn-secondary btn-sm', style: 'margin-top:8px;',
          onclick: function () { showNewVendor = !showNewVendor; drawAll(); },
        }, [showNewVendor ? '취소' : '+ 새 거래처 등록']));

        if (showNewVendor) {
          box.appendChild(vendorRegForm());
        }

        box.appendChild(h('label', {}, ['금액']));
        box.appendChild(h('input', amountInputAttrs(function () { return draft.amount; }, function (v) { draft.amount = v; }), []));

        box.appendChild(h('label', {}, ['내용']));
        box.appendChild(h('input', { type: 'text', placeholder: '예: 철근 자재 구매', value: draft.description, oninput: function (e) { draft.description = e.target.value; } }, []));
      } else {
        box.appendChild(h('label', {}, ['작업자 이름']));
        box.appendChild(h('input', { type: 'text', placeholder: '작업자 성함', value: draft.workerName, oninput: function (e) { draft.workerName = e.target.value; } }, []));

        box.appendChild(h('label', {}, ['주민등록번호']));
        box.appendChild(h('input', { type: 'text', inputmode: 'numeric', placeholder: '예: 900101-1234567', value: draft.workerIdNo, oninput: function (e) { draft.workerIdNo = e.target.value; } }, []));
        box.appendChild(h('div', { class: 'field-hint' }, ['세금/4대보험 신고용으로 저장되며, 화면에는 일부만 표시됩니다.']));

        box.appendChild(h('label', {}, ['은행']));
        box.appendChild(h('input', { type: 'text', placeholder: '예: 국민은행', value: draft.workerBank, oninput: function (e) { draft.workerBank = e.target.value; } }, []));

        box.appendChild(h('label', {}, ['계좌번호']));
        box.appendChild(h('input', { type: 'text', inputmode: 'numeric', placeholder: '계좌번호', value: draft.workerAccount, oninput: function (e) { draft.workerAccount = e.target.value; } }, []));

        box.appendChild(h('label', {}, ['근로일 (근무한 날짜, 여러 개 선택 가능)']));
        var workDateInput = h('input', { type: 'date' }, []);
        var workDateChips = h('div', { class: 'chip-row' }, []);
        function renderWorkDateChips() {
          workDateChips.innerHTML = '';
          draft.workDates.slice().sort().forEach(function (d) {
            workDateChips.appendChild(h('div', { class: 'chip' }, [
              d + ' ',
              h('span', {
                style: 'font-weight:800;cursor:pointer;', onclick: function () {
                  draft.workDates = draft.workDates.filter(function (x) { return x !== d; });
                  renderWorkDateChips();
                },
              }, ['✕']),
            ]));
          });
        }
        renderWorkDateChips();
        box.appendChild(h('div', { style: 'display:flex;gap:8px;align-items:center;margin-top:8px;' }, [
          workDateInput,
          h('button', {
            type: 'button', class: 'btn btn-secondary btn-sm', onclick: function () {
              var d = workDateInput.value;
              if (!d) { toast('달력에서 날짜를 먼저 선택해주세요.'); return; }
              if (draft.workDates.indexOf(d) === -1) { draft.workDates.push(d); renderWorkDateChips(); }
            },
          }, ['+ 근로일 추가']),
        ]));
        box.appendChild(workDateChips);

        box.appendChild(h('label', {}, ['급여']));
        box.appendChild(h('input', amountInputAttrs(function () { return draft.amount; }, function (v) { draft.amount = v; }), []));

        box.appendChild(h('label', {}, ['비고 (선택)']));
        box.appendChild(h('input', { type: 'text', placeholder: '예: 철거 작업 일용직', value: draft.description, oninput: function (e) { draft.description = e.target.value; } }, []));
      }

      box.appendChild(h('label', {}, ['메모 (선택)']));
      box.appendChild(h('textarea', { value: draft.memo, oninput: function (e) { draft.memo = e.target.value; } }, []));

      box.appendChild(h('label', {}, ['증빙 사진/영수증 첨부 (여러 장 가능)']));
      function photoStatusText() {
        if (uploading) return '업로드 중...';
        return draft.photoUrls.length ? (draft.photoUrls.length + '장 첨부됨 ✓') : '첨부된 근거자료(사진)이 없습니다.';
      }
      var photoStatus = h('div', { class: 'field-hint' }, [photoStatusText()]);
      var photoPreview = h('div', { class: 'photo-preview-row' }, []);
      function renderPhotoPreview() {
        photoPreview.innerHTML = '';
        draft.photoUrls.forEach(function (url, idx) {
          photoPreview.appendChild(h('div', { class: 'photo-thumb' }, [
            isPdfUrl(url)
              ? h('a', { class: 'attach-pdf', href: url, target: '_blank', rel: 'noopener' }, ['📄', h('span', {}, ['PDF'])])
              : h('img', { src: url, alt: '첨부 사진' }, []),
            h('button', {
              type: 'button', class: 'photo-thumb-remove',
              onclick: function () {
                draft.photoUrls.splice(idx, 1);
                photoStatus.textContent = photoStatusText();
                renderPhotoPreview();
              },
            }, ['✕']),
          ]));
        });
      }
      renderPhotoPreview();
      // [수정] 예전에는 capture="environment" 때문에 휴대폰에서 카메라만 열리고 갤러리 선택이 불가능했음.
      //   → '카메라 촬영' / '갤러리·파일 선택' 버튼을 분리. 갤러리 쪽은 capture 없이 사진 여러 장 + PDF 선택 가능.
      function handleAttachChange(e) {
        var input = e.target;
        var files = Array.prototype.slice.call(input.files || []);
        input.value = ''; // 같은 파일을 다시 골라도 동작하도록 바로 초기화
        if (!files.length) return;
        uploading = true;
        var total = files.length, done = 0, failed = [];
        photoStatus.textContent = '업로드 중... (0/' + total + ')';
        var uploadNext = function (i) {
          if (i >= files.length) {
            uploading = false;
            photoStatus.textContent = photoStatusText() + (failed.length ? (' · 실패 ' + failed.length + '건: ' + failed.join(', ')) : '');
            renderPhotoPreview();
            return;
          }
          uploadPhoto(files[i]).then(function (url) {
            draft.photoUrls.push(url);
            renderPhotoPreview();
          }).catch(function (err) {
            failed.push((files[i].name || ('파일' + (i + 1))) + '(' + err.message + ')');
          }).then(function () {
            done++;
            photoStatus.textContent = '업로드 중... (' + done + '/' + total + ')';
            uploadNext(i + 1);
          });
        };
        uploadNext(0);
      }
      box.appendChild(h('div', { class: 'attach-btn-row' }, [
        h('label', { class: 'btn attach-btn' }, [
          '📷 카메라 촬영',
          h('input', { type: 'file', accept: 'image/*', capture: 'environment', class: 'attach-input', onchange: handleAttachChange }, []),
        ]),
        h('label', { class: 'btn attach-btn' }, [
          '🖼️ 갤러리·파일 선택',
          h('input', { type: 'file', accept: 'image/*,application/pdf', multiple: 'multiple', class: 'attach-input', onchange: handleAttachChange }, []),
        ]),
      ]));
      box.appendChild(photoStatus);
      box.appendChild(photoPreview);

      box.appendChild(h('div', { class: 'checkbox-row' }, [
        h('input', { type: 'checkbox', id: 'urgentChk', checked: draft.isUrgent, onchange: function (e) { draft.isUrgent = e.target.checked; drawAll(); } }, []),
        h('label', { for: 'urgentChk' }, ['🚨 초긴급 (대표 승인 없이 즉시 처리, 사유 필수 · 사후 감사 대상)']),
      ]));
      if (draft.isUrgent) {
        box.appendChild(h('div', { class: 'banner banner-urgent', style: 'margin-top:8px;' }, [
          '초긴급으로 표시하면 대표 승인 절차 없이 바로 승인 처리되며, 사유와 함께 기록되어 추후 대표님이 확인합니다.',
        ]));
        box.appendChild(h('label', {}, ['초긴급 사유 (필수)']));
        box.appendChild(h('input', { type: 'text', placeholder: '예: 긴급 자재 미납 시 공정 중단', value: draft.urgentReason, oninput: function (e) { draft.urgentReason = e.target.value; } }, []));
      }

      box.appendChild(h('button', {
        class: 'btn btn-primary', onclick: function () {
          if (!draft.date) { toast('날짜를 입력해주세요.'); return; }
          var amt = Number(draft.amount);
          if (!amt || amt <= 0) { toast('금액을 올바르게 입력해주세요.'); return; }
          if (draft.isUrgent && !draft.urgentReason.trim()) { toast('초긴급 사유를 입력해주세요.'); return; }
          if (uploading) { toast('사진 업로드가 끝날 때까지 기다려주세요.'); return; }

          var payload = {
            date: draft.date,
            amount: amt,
            memo: draft.memo,
            photo_urls: draft.photoUrls,
          };

          if (draft.requestType === 'labor') {
            if (!draft.workerName.trim()) { toast('작업자 이름을 입력해주세요.'); return; }
            if (!draft.workDates.length) { toast('근로일을 하나 이상 추가해주세요.'); return; }
            payload.worker_name = draft.workerName.trim();
            payload.worker_id_no = draft.workerIdNo.trim();
            payload.worker_bank = draft.workerBank.trim();
            payload.worker_account = draft.workerAccount.trim();
            payload.work_dates = draft.workDates;
            payload.description = draft.description.trim();
          } else {
            if (!draft.vendorName.trim()) { toast('거래처를 입력해주세요.'); return; }
            if (!draft.description.trim()) { toast('내용을 입력해주세요.'); return; }
            payload.vendor_id = draft.vendorId;
            payload.vendor_name = draft.vendorName.trim();
            payload.description = draft.description.trim();
          }

          if (draft.editingId) {
            api('PUT', '/api/requests/' + draft.editingId, payload).then(function (updated) {
              applyUpdatedRequest(updated);
              toast('수정되었습니다.');
              resetDraft();
              drawAll();
            }).catch(function (err) { toast(err.message); });
            return;
          }

          payload.site_id = STATE.manager.siteId;
          payload.site_name = STATE.manager.siteName;
          payload.manager_name = STATE.manager.name;
          payload.request_type = draft.requestType;
          payload.is_urgent = draft.isUrgent;
          payload.urgent_reason = draft.urgentReason;

          api('POST', '/api/requests', payload).then(function (reqRow) {
            STATE.requests.unshift(reqRow);
            toast(draft.isUrgent ? '초긴급 요청이 제출·자동승인되었습니다.' : (draft.requestType === 'labor' ? '노무비 처리 요청이 제출되었습니다.' : '지출요청이 제출되었습니다.'));
            resetDraft();
            drawAll();
          }).catch(function (err) { toast(err.message); });
        },
      }, [draft.editingId ? '수정 완료' : (draft.requestType === 'labor' ? '노무비 처리 요청 제출' : '지출요청 제출')]));

      if (draft.editingId) {
        box.appendChild(h('button', {
          class: 'btn btn-secondary', style: 'margin-top:8px;',
          onclick: function () { resetDraft(); drawAll(); },
        }, ['수정 취소']));
      }

      return box;
    }

    function vendorRegForm() {
      return h('div', { class: 'card', style: 'margin-top:8px;background:#f9fafb;' }, [
        h('label', {}, ['거래처명']),
        h('input', { type: 'text', value: newVendor.name, oninput: function (e) { newVendor.name = e.target.value; } }, []),
        h('label', {}, ['은행']),
        h('input', { type: 'text', value: newVendor.bank, oninput: function (e) { newVendor.bank = e.target.value; } }, []),
        h('label', {}, ['계좌번호']),
        h('input', { type: 'text', value: newVendor.account, oninput: function (e) { newVendor.account = e.target.value; } }, []),
        h('label', {}, ['연락처']),
        h('input', { type: 'text', value: newVendor.contact, oninput: function (e) { newVendor.contact = e.target.value; } }, []),
        h('label', {}, ['사업자등록번호']),
        h('input', { type: 'text', value: newVendor.bizNo, oninput: function (e) { newVendor.bizNo = e.target.value; } }, []),
        h('button', {
          class: 'btn btn-primary btn-sm', onclick: function () {
            if (!newVendor.name.trim()) { toast('거래처명을 입력해주세요.'); return; }
            api('POST', '/api/vendors', {
              name: newVendor.name.trim(), bank: newVendor.bank, account: newVendor.account,
              contact: newVendor.contact, biz_no: newVendor.bizNo, memo: '',
            }).then(function (v) {
              STATE.vendors.unshift(v);
              draft.vendorId = v.id; draft.vendorName = v.name;
              showNewVendor = false;
              newVendor = { name: '', bank: '', account: '', contact: '', bizNo: '', memo: '' };
              toast('거래처가 등록되었습니다.');
              drawAll();
            }).catch(function (err) { toast(err.message); });
          },
        }, ['거래처 등록']),
      ]);
    }

    function drawList() {
      var wrap2 = h('div', {}, []);
      wrap2.appendChild(h('div', { class: 'section-title' }, ['내가 제출한 요청']));
      var mine = myRequests();
      if (!mine.length) {
        wrap2.appendChild(h('div', { class: 'empty' }, ['제출한 요청이 없습니다.']));
      } else {
        mine.forEach(function (r) {
          var editable = r.status === 'pending' || r.status === 'revision_requested';
          wrap2.appendChild(requestCard(r, {
            actions: editable ? function (row) {
              return h('div', { class: 'req-actions' }, [
                h('button', {
                  class: 'btn btn-secondary', onclick: function () { startEdit(row); },
                }, [row.status === 'revision_requested' ? '✏️ 보완 후 재제출' : '✏️ 수정 (회수)']),
              ]);
            } : null,
          }));
        });
      }
      return wrap2;
    }

    function drawAll() {
      container.innerHTML = '';
      container.appendChild(drawStats());
      container.appendChild(h('div', { class: 'section-title' }, ['새 지출요청']));
      container.appendChild(drawForm());
      container.appendChild(drawList());
    }

    drawAll();
    return wrap;
  }

  // ---------- request card (shared) ----------
  function requestCard(r, opts) {
    opts = opts || {};
    var isLabor = r.request_type === 'labor';
    var card = h('div', { class: 'req-card' }, []);
    var row1 = h('div', { class: 'row1' }, [
      h('div', {}, [
        h('span', { class: 'amount' }, [won(r.amount)]),
        h('span', { class: 'badge ' + (STATUS_BADGE[r.status] || '') }, [STATUS_LABEL[r.status] || r.status]),
        isLabor ? h('span', { class: 'badge badge-labor' }, ['노무비']) : null,
        r.is_urgent ? h('span', { class: 'badge badge-urgent' }, ['초긴급']) : null,
      ]),
    ]);
    card.appendChild(row1);
    card.appendChild(h('div', { class: 'desc' }, [r.description]));
    if (isLabor) {
      var workDates = Array.isArray(r.work_dates) ? r.work_dates.slice().sort() : [];
      card.appendChild(h('div', { class: 'meta' }, [
        r.site_name + ' · ' + r.manager_name + ' · ' + r.date,
        h_br(),
        '작업자: ' + (r.worker_name || '-') + (r.worker_id_no ? (' (' + maskIdNo(r.worker_id_no) + ')') : ''),
        h_br(),
        (r.worker_bank || r.worker_account) ? ('계좌: ' + (r.worker_bank || '-') + ' ' + (r.worker_account || '')) : '계좌 정보 없음',
        h_br(),
        '근로일(' + workDates.length + '일): ' + (workDates.length ? workDates.join(', ') : '-') + (r.memo ? (' · 메모: ' + r.memo) : ''),
      ]));
    } else {
      card.appendChild(h('div', { class: 'meta' }, [
        r.site_name + ' · ' + r.manager_name + ' · ' + r.date,
        h_br(),
        '거래처: ' + (r.vendor_name || '-') + (r.memo ? (' · 메모: ' + r.memo) : ''),
      ]));
    }
    if (r.is_urgent && r.urgent_reason) {
      card.appendChild(h('div', { class: 'banner banner-urgent', style: 'margin-top:8px;' }, ['초긴급 사유: ' + r.urgent_reason]));
    }
    if (r.status === 'rejected' && r.ceo_comment) {
      card.appendChild(h('div', { class: 'field-hint', style: 'color:#b91c1c;' }, ['반려 사유: ' + r.ceo_comment]));
    }
    if (r.status === 'approved' && r.ceo_comment && !r.is_urgent) {
      card.appendChild(h('div', { class: 'field-hint' }, ['승인 의견: ' + r.ceo_comment]));
    }
    if (r.status === 'revision_requested' && r.revision_comment) {
      card.appendChild(h('div', { class: 'banner banner-revision', style: 'margin-top:8px;' }, [
        '보완요청 사유 (' + (r.revision_by || '경리') + '): ' + r.revision_comment,
      ]));
    }
    if (r.ceo_by) {
      card.appendChild(h('div', { class: 'field-hint' }, [(r.is_urgent ? '자동승인' : '승인/반려') + ': ' + r.ceo_by + ' (' + fmtDate(r.ceo_at) + ')']));
    }
    if (r.scheduled_pay_date && r.status !== 'paid') {
      card.appendChild(h('div', { class: 'field-hint' }, ['지출(지급) 예정일: ' + r.scheduled_pay_date]));
    }
    if (r.paid_by) {
      card.appendChild(h('div', { class: 'field-hint' }, ['지급: ' + r.paid_by + ' · ' + r.paid_date + (r.paid_memo ? (' · ' + r.paid_memo) : '')]));
    }
    var cardPhotoUrls = Array.isArray(r.photo_urls) && r.photo_urls.length ? r.photo_urls : (r.photo_url ? [r.photo_url] : []);
    if (cardPhotoUrls.length) {
      var photoRow = h('div', { class: 'req-photo-row' }, []);
      cardPhotoUrls.forEach(function (url) {
        photoRow.appendChild(attachmentTile(url, 'req-photo', function () { openPhotoLightbox(url); }));
      });
      card.appendChild(photoRow);
    }
    if (opts.actions) {
      card.appendChild(opts.actions(r));
    }
    return card;
  }
  function h_br() { return document.createElement('br'); }

  // ---------- photo lightbox (사진 클릭시 확대) ----------
  function openPhotoLightbox(url) {
    var overlay = h('div', { class: 'photo-lightbox', onclick: function () { overlay.remove(); } }, [
      h('img', { src: url, alt: '확대된 사진' }, []),
    ]);
    document.body.appendChild(overlay);
  }

  // ---------- CEO DASHBOARD ----------
  function viewCeoDashboard() {
    var wrap = h('div', {}, [
      topbar('대표 · ' + STATE.me.name, '지출요청 승인'),
      h('div', { class: 'container' }, []),
    ]);
    var container = wrap.querySelector('.container');
    var ceoComments = {};

    unsavedCheckers.push(function () {
      return Object.keys(ceoComments).some(function (id) { return ceoComments[id] && ceoComments[id].trim(); });
    });

    function draw() {
      container.innerHTML = '';
      if (STATE.loading) { container.appendChild(h('div', { class: 'empty' }, ['불러오는 중...'])); return; }

      var pending = STATE.requests.filter(function (r) { return r.status === 'pending'; });
      var urgentAuto = STATE.requests.filter(function (r) { return r.is_urgent; });
      var all = STATE.requests;

      container.appendChild(h('div', { class: 'quick-stats' }, [
        h('div', { class: 'stat-box pending' }, [h('div', { class: 'num' }, [pending.length]), h('div', { class: 'label' }, ['승인대기'])]),
        h('div', { class: 'stat-box approved' }, [h('div', { class: 'num' }, [all.filter(function (r) { return r.status === 'approved' || r.status === 'paid'; }).length]), h('div', { class: 'label' }, ['승인됨'])]),
        h('div', { class: 'stat-box urgent' }, [h('div', { class: 'num' }, [urgentAuto.length]), h('div', { class: 'label' }, ['초긴급건'])]),
      ]));

      var tabs = h('div', { class: 'tabs' }, []);
      [['pending', '승인대기'], ['all', '전체내역'], ['urgentAudit', '초긴급 감사']].forEach(function (t) {
        tabs.appendChild(h('div', { class: 'tab' + (STATE.ceoTab === t[0] ? ' active' : ''), onclick: function () { STATE.ceoTab = t[0]; draw(); } }, [t[1]]));
      });
      container.appendChild(tabs);

      var list;
      if (STATE.ceoTab === 'pending') list = pending;
      else if (STATE.ceoTab === 'urgentAudit') list = urgentAuto;
      else list = all;

      if (!list.length) {
        container.appendChild(h('div', { class: 'empty' }, ['표시할 요청이 없습니다.']));
      } else {
        list.forEach(function (r) {
          container.appendChild(requestCard(r, {
            actions: function (row) {
              if (row.status !== 'pending') return h('div', {}, []);
              if (ceoComments[row.id] === undefined) ceoComments[row.id] = '';
              var actWrap = h('div', {}, [
                h('input', {
                  type: 'text', placeholder: '승인/반려 의견 (선택)', value: ceoComments[row.id],
                  oninput: function (e) { ceoComments[row.id] = e.target.value; },
                }, []),
                h('div', { class: 'req-actions' }, [
                  h('button', {
                    class: 'btn btn-success', onclick: function () {
                      api('POST', '/api/requests/' + row.id + '/decide', { decision: 'approved', comment: ceoComments[row.id] }).then(function (updated) {
                        applyUpdatedRequest(updated);
                        delete ceoComments[row.id];
                        toast('승인 처리되었습니다.');
                        draw();
                      }).catch(function (err) { toast(err.message); });
                    },
                  }, ['승인']),
                  h('button', {
                    class: 'btn btn-danger', onclick: function () {
                      api('POST', '/api/requests/' + row.id + '/decide', { decision: 'rejected', comment: ceoComments[row.id] }).then(function (updated) {
                        delete ceoComments[row.id];
                        applyUpdatedRequest(updated);
                        toast('반려 처리되었습니다.');
                        draw();
                      }).catch(function (err) { toast(err.message); });
                    },
                  }, ['반려']),
                ]),
              ]);
              return actWrap;
            },
          }));
        });
      }

      container.appendChild(h('div', { class: 'section-title' }, ['현장 / 거래처 관리']));
      container.appendChild(siteVendorManageBox());
    }

    draw();
    return wrap;
  }

  // ---------- ACCOUNTANT DASHBOARD ----------
  function viewAccountantDashboard() {
    var wrap = h('div', {}, [
      topbar('경리 · ' + STATE.me.name, '지급 처리 / 지출결의서'),
      h('div', { class: 'container' }, []),
    ]);
    var container = wrap.querySelector('.container');
    var accMemos = {};
    var accScheduleDates = {};
    var accRevisionComments = {};

    unsavedCheckers.push(function () {
      return Object.keys(accMemos).some(function (id) { return accMemos[id] && accMemos[id].trim(); }) ||
        Object.keys(accRevisionComments).some(function (id) { return accRevisionComments[id] && accRevisionComments[id].trim(); });
    });

    function draw() {
      container.innerHTML = '';
      if (STATE.loading) { container.appendChild(h('div', { class: 'empty' }, ['불러오는 중...'])); return; }

      var toPay = STATE.requests.filter(function (r) { return r.status === 'approved'; });
      var revision = STATE.requests.filter(function (r) { return r.status === 'revision_requested'; });
      var paid = STATE.requests.filter(function (r) { return r.status === 'paid'; });

      container.appendChild(h('div', { class: 'quick-stats' }, [
        h('div', { class: 'stat-box pending' }, [h('div', { class: 'num' }, [toPay.length]), h('div', { class: 'label' }, ['지급대기'])]),
        h('div', { class: 'stat-box approved' }, [h('div', { class: 'num' }, [paid.length]), h('div', { class: 'label' }, ['지급완료'])]),
        h('div', { class: 'stat-box urgent' }, [h('div', { class: 'num' }, [toPay.filter(function (r) { return r.is_urgent; }).length]), h('div', { class: 'label' }, ['초긴급'])]),
      ]));

      container.appendChild(exportBox());

      var tabs = h('div', { class: 'tabs' }, []);
      [['toPay', '지급대기'], ['revision', '보완요청중 (' + revision.length + ')'], ['paid', '지급완료']].forEach(function (t) {
        tabs.appendChild(h('div', { class: 'tab' + (STATE.accTab === t[0] ? ' active' : ''), onclick: function () { STATE.accTab = t[0]; draw(); } }, [t[1]]));
      });
      container.appendChild(tabs);

      var list = STATE.accTab === 'toPay' ? toPay : (STATE.accTab === 'revision' ? revision : paid);
      if (!list.length) {
        container.appendChild(h('div', { class: 'empty' }, ['표시할 요청이 없습니다.']));
      } else {
        list.forEach(function (r) {
          container.appendChild(requestCard(r, {
            actions: function (row) {
              var actWrap = h('div', {}, []);
              if (row.status === 'approved') {
                var dateVal = todayStr();
                if (accMemos[row.id] === undefined) accMemos[row.id] = '';
                if (accScheduleDates[row.id] === undefined) accScheduleDates[row.id] = row.scheduled_pay_date || '';
                if (accRevisionComments[row.id] === undefined) accRevisionComments[row.id] = '';

                actWrap.appendChild(h('label', {}, ['지출(지급) 예정일 지정']));
                actWrap.appendChild(h('div', { style: 'display:flex;gap:8px;' }, [
                  h('input', {
                    type: 'date', value: accScheduleDates[row.id],
                    oninput: function (e) { accScheduleDates[row.id] = e.target.value; },
                  }, []),
                  h('button', {
                    class: 'btn btn-secondary btn-sm', onclick: function () {
                      api('POST', '/api/requests/' + row.id + '/schedule-pay', { scheduled_pay_date: accScheduleDates[row.id] }).then(function (updated) {
                        applyUpdatedRequest(updated);
                        toast('지출 예정일이 저장되었습니다.');
                        draw();
                      }).catch(function (err) { toast(err.message); });
                    },
                  }, ['저장']),
                ]));

                actWrap.appendChild(h('label', {}, ['지급일']));
                actWrap.appendChild(h('input', { type: 'date', value: dateVal, oninput: function (e) { dateVal = e.target.value; } }, []));
                actWrap.appendChild(h('input', {
                  type: 'text', placeholder: '지급 메모 (선택)', value: accMemos[row.id],
                  oninput: function (e) { accMemos[row.id] = e.target.value; },
                }, []));
                actWrap.appendChild(h('div', { class: 'req-actions' }, [
                  h('button', {
                    class: 'btn btn-success', onclick: function () {
                      api('POST', '/api/requests/' + row.id + '/pay', { paid_date: dateVal, paid_memo: accMemos[row.id] }).then(function (updated) {
                        applyUpdatedRequest(updated);
                        delete accMemos[row.id];
                        toast('지급 처리되었습니다.');
                        draw();
                      }).catch(function (err) { toast(err.message); });
                    },
                  }, ['지급 완료 처리']),
                ]));

                actWrap.appendChild(h('label', {}, ['보완요청 사유']));
                actWrap.appendChild(h('input', {
                  type: 'text', placeholder: '예: 증빙 사진 재첨부 필요, 금액 확인 필요 등', value: accRevisionComments[row.id],
                  oninput: function (e) { accRevisionComments[row.id] = e.target.value; },
                }, []));
                actWrap.appendChild(h('div', { class: 'req-actions' }, [
                  h('button', {
                    class: 'btn btn-danger', onclick: function () {
                      var comment = (accRevisionComments[row.id] || '').trim();
                      if (!comment) { toast('보완요청 사유를 입력해주세요.'); return; }
                      api('POST', '/api/requests/' + row.id + '/request-revision', { comment: comment }).then(function (updated) {
                        applyUpdatedRequest(updated);
                        delete accRevisionComments[row.id];
                        toast('현장담당자에게 보완요청을 전달했습니다.');
                        draw();
                      }).catch(function (err) { toast(err.message); });
                    },
                  }, ['🔁 보완요청 (현장담당자에게 반려)']),
                ]));
              }
              if (row.status === 'revision_requested') {
                actWrap.appendChild(h('div', { class: 'field-hint' }, ['현장담당자의 재제출을 기다리는 중입니다. 재제출되면 대표 승인 없이 바로 이 화면(지급대기)으로 돌아옵니다.']));
              }
              actWrap.appendChild(h('div', { class: 'req-actions' }, [
                h('button', { class: 'btn btn-secondary', onclick: function () { printRequest(row); } }, ['🖨 지출결의서 인쇄']),
              ]));
              return actWrap;
            },
          }));
        });
      }

      container.appendChild(h('div', { class: 'section-title' }, ['현장 / 거래처 관리']));
      container.appendChild(siteVendorManageBox());
    }

    draw();
    return wrap;
  }

  function exportBox() {
    var monthVal = new Date().toISOString().slice(0, 7);
    return h('div', { class: 'card' }, [
      h('label', {}, ['월별 엑셀 내보내기']),
      h('input', { type: 'month', value: monthVal, oninput: function (e) { monthVal = e.target.value; } }, []),
      h('div', { class: 'req-actions' }, [
        h('button', { class: 'btn btn-secondary', onclick: function () { window.location.href = '/api/requests/export?month=' + encodeURIComponent(monthVal); } }, ['이번 달 다운로드']),
        h('button', { class: 'btn btn-secondary', onclick: function () { window.location.href = '/api/requests/export'; } }, ['전체 다운로드']),
      ]),
    ]);
  }

  function siteVendorManageBox() {
    var wrap = h('div', {}, []);
    var newSiteName = '';
    var newVendor = { name: '', bank: '', account: '', contact: '', bizNo: '' };

    unsavedCheckers.push(function () {
      return !!(newSiteName && newSiteName.trim()) || !!(newVendor.name && newVendor.name.trim());
    });

    var siteChipsRow = h('div', { class: 'chip-row' }, STATE.sites.map(function (s) {
      return h('div', { class: 'chip site-manage-chip' + (s.active === false ? ' inactive' : '') }, [
        h('span', {}, [s.name + (s.active === false ? ' (종료됨)' : '')]),
        h('button', {
          type: 'button', class: 'chip-toggle-btn',
          onclick: function () {
            var nextActive = s.active === false;
            api('PATCH', '/api/sites/' + s.id, { active: nextActive }).then(function (updated) {
              var idx = STATE.sites.findIndex(function (x) { return x.id === updated.id; });
              if (idx >= 0) STATE.sites[idx] = updated;
              toast(nextActive ? '현장을 다시 활성화했습니다.' : '현장을 종료 처리했습니다. (현장담당자 선택 목록에서 제외되며, 기존 요청 내역은 그대로 보존됩니다)');
              render();
            }).catch(function (err) { toast(err.message); });
          },
        }, [s.active === false ? '재개' : '종료']),
      ]);
    }));

    var siteCard = h('div', { class: 'card' }, [
      h('label', {}, ['현장 목록 (' + STATE.sites.length + ')']),
      siteChipsRow,
      h('label', {}, ['새 현장 추가']),
      h('input', { type: 'text', placeholder: '현장 이름', oninput: function (e) { newSiteName = e.target.value; } }, []),
      h('button', {
        class: 'btn btn-secondary btn-sm', onclick: function () {
          if (!newSiteName.trim()) { toast('현장 이름을 입력해주세요.'); return; }
          api('POST', '/api/sites', { name: newSiteName.trim(), manager: '' }).then(function (s) {
            STATE.sites.unshift(s);
            toast('현장이 추가되었습니다.');
            render();
          }).catch(function (err) { toast(err.message); });
        },
      }, ['현장 추가']),
    ]);

    var vendorCard = h('div', { class: 'card' }, [
      h('label', {}, ['거래처 목록 (' + STATE.vendors.length + ')']),
      h('div', { class: 'chip-row' }, STATE.vendors.map(function (v) { return h('div', { class: 'chip' }, [v.name]); })),
      h('label', {}, ['새 거래처 등록']),
      h('input', { type: 'text', placeholder: '거래처명', oninput: function (e) { newVendor.name = e.target.value; } }, []),
      h('input', { type: 'text', placeholder: '은행', oninput: function (e) { newVendor.bank = e.target.value; } }, []),
      h('input', { type: 'text', placeholder: '계좌번호', oninput: function (e) { newVendor.account = e.target.value; } }, []),
      h('input', { type: 'text', placeholder: '연락처', oninput: function (e) { newVendor.contact = e.target.value; } }, []),
      h('input', { type: 'text', placeholder: '사업자등록번호', oninput: function (e) { newVendor.bizNo = e.target.value; } }, []),
      h('button', {
        class: 'btn btn-secondary btn-sm', onclick: function () {
          if (!newVendor.name.trim()) { toast('거래처명을 입력해주세요.'); return; }
          api('POST', '/api/vendors', {
            name: newVendor.name.trim(), bank: newVendor.bank, account: newVendor.account,
            contact: newVendor.contact, biz_no: newVendor.bizNo, memo: '',
          }).then(function (v) {
            STATE.vendors.unshift(v);
            toast('거래처가 등록되었습니다.');
            render();
          }).catch(function (err) { toast(err.message); });
        },
      }, ['거래처 등록']),
    ]);

    wrap.appendChild(siteCard);
    wrap.appendChild(vendorCard);
    return wrap;
  }

  function applyUpdatedRequest(updated) {
    var idx = STATE.requests.findIndex(function (r) { return r.id === updated.id; });
    if (idx >= 0) STATE.requests[idx] = updated;
  }

  // ---------- print (지출결의서) ----------
  function printRequest(r) {
    var area = document.getElementById('printArea');
    area.innerHTML = '';
    area.appendChild(h('h2', {}, ['지 출 결 의 서']));
    area.appendChild(h('div', { class: 'sub-title' }, ['파인스페이스']));

    var table = h('table', { class: 'print-table' }, []);
    function row(label, val) {
      table.appendChild(h('tr', {}, [h('th', {}, [label]), h('td', {}, [val || '-'])]));
    }
    row('현장', r.site_name);
    row('담당자', r.manager_name);
    row('요청일', r.date);
    if (r.request_type === 'labor') {
      var workDates = Array.isArray(r.work_dates) ? r.work_dates.slice().sort() : [];
      row('작업자', r.worker_name);
      row('주민등록번호', r.worker_id_no); // 인쇄본은 세무/4대보험 신고 등 실제 업무용이므로 원본 표시
      row('계좌', (r.worker_bank || '-') + ' ' + (r.worker_account || ''));
      row('근로일 (' + workDates.length + '일)', workDates.join(', '));
    } else {
      row('거래처', r.vendor_name);
    }
    row('금액', won(r.amount));
    row('내용', r.description);
    row('메모', r.memo);
    row('구분', (r.is_urgent ? '초긴급 (사유: ' + r.urgent_reason + ')' : '일반') + (r.request_type === 'labor' ? ' · 노무비' : ' · 지출요청'));
    row('승인', (r.ceo_by || '-') + (r.ceo_at ? (' / ' + fmtDate(r.ceo_at)) : ''));
    row('승인의견', r.ceo_comment);
    if (r.revision_comment) row('보완요청 이력', r.revision_comment);
    row('지출(지급) 예정일', r.scheduled_pay_date);
    row('지급', (r.paid_by || '-') + (r.paid_date ? (' / ' + r.paid_date) : ''));
    row('지급메모', r.paid_memo);
    area.appendChild(table);

    var printPhotoUrls = Array.isArray(r.photo_urls) && r.photo_urls.length ? r.photo_urls : (r.photo_url ? [r.photo_url] : []);
    if (printPhotoUrls.length) {
      area.appendChild(h('div', { class: 'evidence-title' }, ['첨부 증빙자료 (' + printPhotoUrls.length + '장)']));
      var evidenceRow = h('div', { class: 'evidence-photo-row' }, []);
      printPhotoUrls.forEach(function (url) {
        if (isPdfUrl(url)) {
          evidenceRow.appendChild(h('div', { class: 'evidence-pdf' }, ['📄 PDF 첨부: ', h('a', { href: url, target: '_blank', rel: 'noopener' }, [url.split('/').pop()])]));
        } else {
          evidenceRow.appendChild(h('img', { class: 'evidence-photo', src: url }, []));
        }
      });
      area.appendChild(evidenceRow);
    } else {
      area.appendChild(h('div', { class: 'evidence-title' }, ['첨부된 근거자료(사진)이 없습니다.']));
    }

    area.appendChild(h('div', { class: 'sign-row' }, [
      h('div', {}, ['대표: ' + (r.ceo_by || '_______') + ' (인)']),
      h('div', {}, ['경리: ' + (r.paid_by || '_______') + ' (인)']),
    ]));

    area.classList.add('active');
    setTimeout(function () {
      window.print();
    }, 50);
  }
  window.addEventListener('afterprint', function () {
    var area = document.getElementById('printArea');
    area.classList.remove('active');
    area.innerHTML = '';
  });

  // ---------- boot ----------
  function boot() {
    api('GET', '/api/auth/me').then(function (data) {
      if (data.role === 'ceo') {
        STATE.me = { role: 'ceo', name: data.name };
        STATE.view = 'CEO_DASHBOARD';
      } else if (data.role === 'accountant') {
        STATE.me = { role: 'accountant', name: data.name };
        STATE.view = 'ACCOUNTANT_DASHBOARD';
      }
      STATE.loading = true;
      render();
      return refreshAll().then(function () {
        STATE.loading = false;
        render();
        startPolling();
      });
    }).catch(function () {
      render();
    });
  }

  boot();
})();
