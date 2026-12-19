/* Copper proxy fault codes.
   Every failed page load gets a stage code and a random reference, like CP-RL01-a1b2c3.
   This file only classifies local errors. It sends no data anywhere. */
(function (root) {
  'use strict';

  var CODES = {
    SW01: {
      stage: 'Service Worker',
      title: 'Service Worker registration failed',
      explanation: 'The browser could not register the service worker for this proxy mode. A proxy file may be missing, or the browser refused the worker.'
    },
    SW02: {
      stage: 'Service Worker',
      title: 'Service Worker did not take control',
      explanation: 'The service worker started but did not activate or take control of the page in time. Try again, or use another proxy mode.'
    },
    SW03: {
      stage: 'Service Worker',
      title: 'Service Workers are not available',
      explanation: 'This browser or page cannot use service workers. The Scramjet and Ultraviolet modes need service workers and a secure HTTPS page.'
    },
    RL01: {
      stage: 'Wisp relay',
      title: 'Wisp relay refused the connection',
      explanation: 'The Wisp relay refused Copper\'s connection. The relay may be down, may reject this site, or may block this browser address.'
    },
    RL02: {
      stage: 'Wisp relay',
      title: 'Wisp relay closed the connection',
      explanation: 'The Wisp relay connected, then closed the connection before the page could finish loading.'
    },
    RL03: {
      stage: 'Wisp relay',
      title: 'Wisp relay is unreachable',
      explanation: 'Copper could not reach the Wisp relay. Check the Wisp server address in settings and your network connection.'
    },
    DN01: {
      stage: 'DNS',
      title: 'Domain not found',
      explanation: 'Copper could not find this domain name. Check the spelling, or the site may no longer exist.'
    },
    NT01: {
      stage: 'Network',
      title: 'Network unreachable',
      explanation: 'Copper could not reach the network. You may be offline, or a firewall may be blocking the connection.'
    },
    NT02: {
      stage: 'Network',
      title: 'Connection failed',
      explanation: 'The connection to the server failed or was refused before the page could load.'
    },
    NT03: {
      stage: 'Network',
      title: 'Request timed out',
      explanation: 'The server took too long to answer. The site may be slow, busy, or blocked on this network.'
    },
    TL01: {
      stage: 'TLS / SSL',
      title: 'TLS certificate problem',
      explanation: 'The site\'s TLS certificate is invalid or not trusted, so Copper stopped the secure connection.'
    },
    TL02: {
      stage: 'TLS / SSL',
      title: 'TLS handshake failed',
      explanation: 'Copper could not set up a secure connection. The site may not support the TLS version or cipher that the proxy needs.'
    },
    TL03: {
      stage: 'TLS / SSL',
      title: 'Secure connection interrupted',
      explanation: 'The secure connection was interrupted or blocked. A firewall or the site\'s TLS settings may be causing this.'
    },
    LT01: {
      stage: 'Lite worker',
      title: 'Lite worker fetch failed',
      explanation: 'Copper could not reach the Lite worker or load this page through it. The worker may be down, misconfigured, or blocked by your network.'
    },
    LT02: {
      stage: 'Lite worker',
      title: 'Lite worker blocked the request',
      explanation: 'The Lite worker refused the request. This Copper address may not be on the worker\'s allowed list, or the target address is blocked.'
    }
  };

  function valid(code) {
    return typeof code === 'string' && Object.prototype.hasOwnProperty.call(CODES, code);
  }

  function hex6() {
    var bytes = new Uint8Array(3), i;
    if (root.crypto && typeof root.crypto.getRandomValues === 'function') {
      root.crypto.getRandomValues(bytes);
    } else {
      for (i = 0; i < 3; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    return Array.prototype.map.call(bytes, function (b) {
      return (b < 16 ? '0' : '') + b.toString(16);
    }).join('');
  }

  function create(code, extra) {
    extra = extra || {};
    if (!valid(code)) code = 'NT02';
    var info = CODES[code];
    var ref = typeof extra.ref === 'string' && /^[0-9a-f]{6}$/i.test(extra.ref) ? extra.ref.toLowerCase() : hex6();
    return {
      code: code,
      ref: ref,
      id: 'CP-' + code + '-' + ref,
      stage: info.stage,
      title: info.title,
      explanation: info.explanation,
      mode: extra.mode || '',
      url: extra.url || '',
      detail: extra.detail ? String(extra.detail).slice(0, 240) : '',
      at: Date.now()
    };
  }

  /* Turn a browser, worker, relay, or fetch error into one of the codes above.
     context: { mode, phase, url, codeHint } */
  function classify(err, context) {
    context = context || {};
    var raw = err && err.message ? String(err.message) : String(err == null ? '' : err);
    var name = err && err.name ? String(err.name) : '';
    var msg = (name + ' ' + raw).toLowerCase();
    var mode = context.mode || '';
    var phase = context.phase || '';
    var hint = (err && err.faultCode) || context.codeHint;
    var code = '';

    if (valid(hint)) code = hint;
    else if (/service ?worker|serviceworker|worker activation|worker did not start|worker never became active|uv-sw|sj-sw/.test(msg)) {
      if (/unavailable|not supported|not available|insecure|requires? https|use https|not in a secure context/.test(msg)) code = 'SW03';
      else if (/activation|activate|did not start|never became|never active|control|waiting|timed out/.test(msg)) code = 'SW02';
      else code = 'SW01';
    } else if (/wisp|relay|websocket|libcurl|baremux|socket|ws:\/\/|wss:\/\//.test(msg)) {
      if (/refus|econnrefused|rejected|not allowed|denied|403|404/.test(msg)) code = 'RL01';
      else if (/clos|reset|disconnect|terminat|gone|eof|broken pipe|lost/.test(msg)) code = 'RL02';
      else code = 'RL03';
    } else if (/enotfound|eai_noname|eai_again|nxdomain|err_name_not_resolved|dns|no such host|host not found|getaddrinfo|could not resolve/.test(msg)) {
      code = 'DN01';
    } else if (/cert|ssl|tls|x509|self[- ]signed|err_cert|err_ssl/.test(msg)) {
      if (/handshake|protocol|cipher|version|unsupported/.test(msg)) code = 'TL02';
      else if (/blocked|interrupted|reset|closed/.test(msg)) code = 'TL03';
      else code = 'TL01';
    } else if (/timed? ?out|etimedout|err_timed_out|timeout|abort/.test(msg)) {
      code = (phase === 'engine' && (mode === 'scramjet' || mode === 'uv')) ? 'RL03' : 'NT03';
    } else if (/enetunreach|ehostunreach|err_internet_disconnected|err_network|network unreachable|internet disconnected|offline|no route|unreachable/.test(msg)) {
      code = 'NT01';
    } else if (phase === 'sw' && (mode === 'scramjet' || mode === 'uv') && /failed to fetch|networkerror|load failed|network/.test(msg)) {
      code = 'RL03';
    } else if ((mode === 'scramjet' || mode === 'uv') && phase === 'engine' && /failed to fetch|networkerror|load failed|import|missing \/|uv\.bundle|scramjet\.js|controller/.test(msg)) {
      code = 'RL03';
    } else if (/econnrefused|err_connection_refused|connection refused|connection reset|econnreset|err_connection_closed|err_connection_failed|failed to fetch|networkerror|load failed|missing \/|proxy engine|uv\.bundle|scramjet\.js|controller/.test(msg)) {
      code = /missing \/|proxy engine|uv\.bundle|scramjet\.js|controller/.test(msg) ? 'RL03' : 'NT02';
    } else if (mode === 'lite' || /copper_lite|lite worker/.test(msg)) {
      code = 'LT01';
    } else if (mode === 'scramjet' || mode === 'uv') {
      code = phase === 'engine' ? 'RL03' : 'NT02';
    } else {
      code = 'NT02';
    }

    return create(code, { mode: mode, url: context.url || '', detail: raw || (err && err.faultCode) || '' });
  }

  root.CopperFaults = { CODES: CODES, create: create, classify: classify, hex6: hex6 };
})(typeof window !== 'undefined' ? window : globalThis);
