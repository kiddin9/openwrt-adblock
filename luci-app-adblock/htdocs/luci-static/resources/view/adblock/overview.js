'use strict';
'require dom';
'require view';
'require poll';
'require fs';
'require ui';
'require uci';
'require form';
'require uqr';
'require tools.widgets as widgets';
'require view.adblock.common as Common';

function syncAdvancedMode(show) {
	const wrap = document.getElementById('adb-map-wrap');
	if (wrap) {
		if (!show) {
			const genTab = wrap.querySelector('.cbi-tabmenu li[data-tab="general"] a, .cbi-tabmenu li[data-tab="general"]');
			if (genTab) genTab.click();
		}
		wrap.classList.toggle('adb-basic-mode', !show);
	}
	Common.syncNav(show);
}

function formatStateLabel(state) {
	const labels = {
		'enabled': _('Running'),
		'disabled': _('Disabled'),
		'stopped': _('Disabled'),
		'paused': _('Paused'),
		'processing': _('Processing...'),
		'error': _('Error')
	};
	return labels[state] || state || '-';
}

function handleQuickRefresh() {
	const btn = document.getElementById('btn_quick_refresh');
	const msgEl = document.getElementById('refresh_msg');
	const domEl = document.getElementById('domains');
	const status = document.getElementById('status');
	const map = document.querySelector('.cbi-map');
	const prevDomains = domEl ? domEl.textContent.trim() : '0';

	if (btn) {
		btn.disabled = true;
		btn.textContent = _('Refresh...');
	}
	if (msgEl) msgEl.textContent = '';

	return dom.callClassMethod(map, 'save')
		.then(L.bind(ui.changes.apply, ui.changes))
		.then(function () {
			uci.unload('adblock');
			return uci.load('adblock').catch(() => 0);
		})
		.then(function () {
			if (uci.get('adblock', 'global', 'adb_enabled') !== '1') {
				if (btn) {
					btn.disabled = false;
					btn.textContent = _('Refresh Data');
				}
				Common.notify(_('Please enable the adblock service first before refreshing rules.'), 'warning');
				return;
			}

			if (status) {
				status._adbRuntime = null;
				status.setAttribute('data-state', 'processing');
				status.classList.add('spinning');
			}
			const stateEl = document.getElementById('state');
			if (stateEl) stateEl.textContent = formatStateLabel('processing');

			return fs.exec_direct('/etc/init.d/adblock', ['reload']).then(function () {
				let tries = 0;
				const timer = setInterval(function () {
					tries++;
					L.resolveDefault(fs.read_direct('/var/run/adblock/adblock.runtime.json'), null).then(function (res) {
						let info = null;
						try { info = res ? JSON.parse(res) : null; } catch (e) { }
						if (!info || info.adblock_status === 'processing') {
							if (tries >= 60) {
								clearInterval(timer);
								if (btn) {
									btn.disabled = false;
									btn.textContent = _('Refresh Data');
								}
							}
							return;
						}
						clearInterval(timer);
						if (btn) {
							btn.disabled = false;
							btn.textContent = _('Refresh Data');
						}
						if (msgEl) {
							const curDomains = String(info.blocked_domains || '0').trim();
							if (info.adblock_status === 'error') {
								msgEl.style.color = 'var(--adb-err)';
								msgEl.textContent = _('Refresh Error!');
							} else if (curDomains === prevDomains && curDomains !== '0' && curDomains !== '-') {
								msgEl.style.color = 'var(--adb-ok)';
								msgEl.textContent = _('No new data!');
							} else {
								msgEl.style.color = 'var(--adb-ok)';
								msgEl.textContent = _('Refresh OK!') + ' ' + _('Total Records:') + ' ' + curDomains;
							}
						}
					});
				}, 2000);
			});
		})
		.catch(function () {
			if (btn) {
				btn.disabled = false;
				btn.textContent = _('Refresh Data');
			}
			if (msgEl) {
				msgEl.style.color = 'var(--adb-err)';
				msgEl.textContent = _('Refresh Error!');
			}
		});
}

function handleAction(ev) {
	const status = document.getElementById('status');
	const curState = status ? (status.getAttribute('data-state') || '') : '';
	const map = document.querySelector('.cbi-map');

	if (ev === 'restart' || ev === 'reload') {
		const prevEnabled = uci.get('adblock', 'global', 'adb_enabled');
		const prevRuleKey = JSON.stringify([
			L.toArray(uci.get('adblock', 'global', 'adb_urls')),
			L.toArray(uci.get('adblock', 'global', 'adb_feed')),
			uci.get('adblock', 'global', 'adb_block_cnshort')
		]);

		document.querySelectorAll('.cbi-page-actions button').forEach(function (btn) {
			btn.disabled = true;
			btn.blur();
		});

		return dom.callClassMethod(map, 'save')
			.then(L.bind(ui.changes.apply, ui.changes))
			.then(function () {
				uci.unload('adblock');
				return uci.load('adblock').catch(() => 0);
			})
			.then(function () {
				const nowEnabled = uci.get('adblock', 'global', 'adb_enabled') === '1';
				const nowRuleKey = JSON.stringify([
					L.toArray(uci.get('adblock', 'global', 'adb_urls')),
					L.toArray(uci.get('adblock', 'global', 'adb_feed')),
					uci.get('adblock', 'global', 'adb_block_cnshort')
				]);
				syncAdvancedMode(uci.get('adblock', 'global', 'adb_advanced') === '1');

				if (!nowEnabled) {
					const wasRunning = (prevEnabled === '1') || ['enabled', 'paused', 'processing'].includes(curState);
					const stopTask = wasRunning
						? L.resolveDefault(fs.exec_direct('/etc/init.d/adblock', ['stop']), '')
						: Promise.resolve();
					return stopTask.finally(function () {
						if (status) {
							status._adbRuntime = null;
							status.classList.remove('spinning');
							status.setAttribute('data-state', 'disabled');
						}
						const stateEl = document.getElementById('state');
						if (stateEl) stateEl.textContent = formatStateLabel('disabled');
						const domEl = document.getElementById('domains');
						if (domEl) domEl.textContent = '0';
						document.querySelectorAll('.cbi-page-actions button').forEach(btn => btn.disabled = false);
						if (!wasRunning) {
							Common.notify(_('Settings saved (service is currently disabled).'), 'info');
						}
					});
				}

				const action = (ev === 'restart' && (prevEnabled !== '1' || prevRuleKey !== nowRuleKey)) ? 'reload' : ev;
				if (status) {
					status._adbRuntime = null;
					status.setAttribute('data-state', 'processing');
					status.classList.add('spinning');
				}
				const stateEl = document.getElementById('state');
				if (stateEl) stateEl.textContent = formatStateLabel('processing');

				return fs.exec_direct('/etc/init.d/adblock', [action]).finally(function () {
					document.querySelectorAll('.cbi-page-actions button').forEach(btn => btn.disabled = false);
				});
			})
			.catch(function () {
				document.querySelectorAll('.cbi-page-actions button').forEach(btn => btn.disabled = false);
			});
	}

	if (ev === 'stop' && ['disabled', 'stopped', ''].includes(curState) && uci.get('adblock', 'global', 'adb_enabled') !== '1') {
		return Promise.resolve();
	}
	if (ev === 'stop') {
		const btnSuspend = document.getElementById('btn_suspend');
		if (btnSuspend) btnSuspend.textContent = _('Suspend');
	} else if (curState === 'paused') {
		ev = 'resume';
	}
	if (status) status._adbRuntime = null;
	document.querySelectorAll('.cbi-page-actions button').forEach(function (btn) {
		btn.disabled = true;
		btn.blur();
	});
	return fs.exec_direct('/etc/init.d/adblock', [ev]).finally(function () {
		document.querySelectorAll('.cbi-page-actions button').forEach(btn => btn.disabled = false);
	});
}

function parsePairs(text) {
	const pairs = [];
	(text || '').split(', ').forEach(function (item) {
		const idx = item.indexOf(': ');
		if (idx > 0) pairs.push([item.substring(0, idx), item.substring(idx + 2)]);
		else if (item.trim()) pairs.push([null, item.trim()]);
	});
	return pairs;
}

function pickValue(pairs, key) {
	for (let i = 0; i < pairs.length; i++) {
		if (pairs[i][0] === key) return pairs[i][1];
	}
	return '-';
}

function flagChips(text) {
	const flags = [];
	parsePairs(text).forEach(function (pair) {
		if (!pair[0]) return;
		const group = pair[0].match(/^(.*?)\s*\(([^()]*\/[^()]*)\)$/);
		if (group) {
			const names = group[2].split('/');
			const values = pair[1].split('/');
			if (names.length === values.length) {
				names.forEach((n, i) => flags.push([group[1] + ' ' + n, values[i]]));
				return;
			}
		}
		flags.push(pair);
	});
	return flags.sort((a, b) => a[0].localeCompare(b[0])).map(function (flag) {
		const on = flag[1] === '\u2714';
		return E('span', { 'class': 'adb-chip ' + (on ? 'adb-chip-on' : 'adb-chip-off') }, [
			E('span', { 'class': 'adb-mark' }, [on ? '\u2714' : '\u2718']),
			flag[0]
		]);
	});
}

function stackNodes(pairs, mono) {
	const nodes = [];
	pairs.forEach(function (pair) {
		if (pair[0]) {
			nodes.push(E('span', { 'class': 'adb-key' }, [pair[0], ' ']));
			nodes.push(E('span', { 'class': mono ? 'adb-mono' : '' }, [pair[1]]));
		} else {
			nodes.push(E('span', { 'class': mono ? 'adb-full adb-mono' : 'adb-full' }, [pair[1]]));
		}
	});
	return nodes.length ? nodes : ['-'];
}

return view.extend({
	load: function () {
		return Promise.all([
			L.resolveDefault(fs.read_direct('/etc/adblock/adblock.custom.feeds'), ''),
			L.resolveDefault(fs.read_direct('/etc/adblock/adblock.feeds'), ''),
			L.resolveDefault(fs.read_direct('/etc/adblock/adblock.categories'), ''),
			uci.load('adblock').catch(() => 0)
		]);
	},

	render: function (result) {
		if (!result[3] || !uci.sections('adblock').length) {
			Common.notify(_('No adblock config found!'), 'error');
			return;
		}

		let m, s, o;
		m = new form.Map('adblock', _('Adblock'), _('Configuration of the adblock package to block ad/abuse domains by using DNS. For further information please check the %s.').format(`<a style="color:#37c;font-weight:bold;" href="https://github.com/openwrt/packages/blob/master/net/adblock/README.md" target="_blank" rel="noreferrer noopener">${_('online documentation')}</a>`));

		const setText = (id, value) => {
			const el = document.getElementById(id);
			if (el) el.textContent = (value === 0 || value) ? value : '-';
		};
		const setNodes = (id, nodes) => {
			const el = document.getElementById(id);
			if (el) dom.content(el, nodes);
		};

		let parseErrCount = 0;
		poll.add(function () {
			return L.resolveDefault(fs.read_direct('/var/run/adblock/adblock.runtime.json'), null).then(function (res) {
				const status = document.getElementById('status');
				const buttons = document.querySelectorAll('.cbi-page-actions button');
				if (!res || !res.trim()) {
					if (status && status._adbRuntime !== '__empty__') {
						const cfgEnabled = uci.get('adblock', 'global', 'adb_enabled') === '1';
						status.classList.remove('spinning');
						status.setAttribute('data-state', cfgEnabled ? '' : 'disabled');
						setText('state', cfgEnabled ? '-' : formatStateLabel('disabled'));
						if (!cfgEnabled) setText('domains', '0');
						buttons.forEach(btn => btn.disabled = false);
						status._adbRuntime = '__empty__';
					}
					return;
				}
				if (status && status._adbRuntime === res) return;

				let info = null;
				try {
					info = JSON.parse(res);
					parseErrCount = 0;
					if (!poll.active()) poll.start();
				} catch (e) {
					if (++parseErrCount >= 5) {
						Common.notify(_('Unable to parse the adblock runtime information!'), 'error');
						poll.stop();
					}
					if (status) {
						status.setAttribute('data-state', '');
						setText('state', '-');
						buttons.forEach(btn => btn.disabled = false);
						status.classList.remove('spinning');
					}
					return;
				}

				if (status && info) {
					const state = info.adblock_status || '-';
					status.setAttribute('data-state', state === 'stopped' ? 'disabled' : state);
					setText('state', formatStateLabel(state));
					setText('versions', `${info.frontend_ver || '-'} / ${info.backend_ver || '-'}`);
					if (state === 'processing') {
						buttons.forEach(btn => { btn.disabled = true; btn.blur(); });
						status.classList.add('spinning');
					} else {
						status.classList.remove('spinning');
						const btnSuspend = document.getElementById('btn_suspend');
						if (btnSuspend) btnSuspend.textContent = (state === 'paused') ? _('Resume') : _('Suspend');
						buttons.forEach(btn => btn.disabled = false);
					}
				}
				if (info) {
					const runPairs = parsePairs(info.last_run);
					const feeds = (Array.isArray(info.active_feeds) ? info.active_feeds : []).filter(f => f && f !== '-');
					let plain = 0;
					const sys = parsePairs(info.system_info).filter(p => p[0] || ++plain === 1).map(p => p[0] ? p : ['system', p[1]]);
					setText('domains', info.blocked_domains);
					setText('backup', info.backup_cnt);
					setText('last', pickValue(runPairs, 'date / time'));
					setText('last_sub', [pickValue(runPairs, 'mode'), pickValue(runPairs, 'duration'), pickValue(runPairs, 'memory')].filter(v => v !== '-').join(', '));
					setNodes('feeds', feeds.length ? feeds.map(f => E('span', { 'class': 'adb-chip adb-chip-feed' }, [f])) : ['-']);
					setNodes('flags', flagChips(info.run_flags));
					setNodes('backend', stackNodes(parsePairs(info.dns_backend), false));
					setNodes('ifaces', stackNodes(parsePairs(info.run_ifaces), false));
					setNodes('sys', stackNodes(sys, false));
					setNodes('run', stackNodes(parsePairs(info.run_information), true));
				}
				if (status) status._adbRuntime = res;
			});
		}, 2);

		/*
			status dashboard
		*/
		s = m.section(form.NamedSection, 'global');
		s.render = function () {
			const initEnabled = uci.get('adblock', 'global', 'adb_enabled') === '1';
			const style = E('style', { 'type': 'text/css' }, [
				'#adb-status{--adb-card-bg:rgba(128,128,128,.07);--adb-card-border:rgba(128,128,128,.28);--adb-muted:GrayText;--adb-ok:#1f8a5f;--adb-warn:#a8760a;--adb-err:#c0392b;--adb-info:#2f6fb0;--adb-ok-bg:rgba(31,138,95,.14);--adb-info-bg:rgba(47,111,176,.14)}' +
				'@media (prefers-color-scheme:dark){#adb-status{--adb-ok:#63c79b;--adb-warn:#d9ab4e;--adb-err:#e8897e;--adb-info:#7fb3e8}}' +
				'#adb-status .adb-grid{display:grid;gap:.75em;grid-template-columns:repeat(auto-fit,minmax(12em,1fr));margin-bottom:.75em}' +
				'#adb-status .adb-grid:last-child,#adb-status .adb-block:last-child{margin-bottom:0}' +
				'#adb-status .adb-card{background:var(--adb-card-bg);border:1px solid var(--adb-card-border);border-radius:8px;padding:.75em .95em;min-width:0;overflow-wrap:break-word}' +
				'#adb-status .adb-block{margin-bottom:.75em}' +
				'#adb-status .adb-label{font-size:.85em;color:var(--adb-muted);margin-bottom:.3em;display:flex;align-items:center;justify-content:space-between;gap:.5em}' +
				'#adb-status .adb-sub{font-size:.8em;color:var(--adb-muted);margin-top:.3em}' +
				'#adb-status .adb-value{font-size:1.5em;line-height:1.3;font-variant-numeric:tabular-nums}' +
				'#adb-status .adb-dom-row{display:flex;align-items:center;justify-content:space-between;gap:.6em;flex-wrap:wrap}' +
				'#adb-status .adb-mini-btn{padding:.15em .65em!important;font-size:.82em!important;line-height:1.5!important;height:auto!important;min-height:0!important}' +
				'#adb-status .adb-state{display:flex;align-items:center;gap:.5em}' +
				'#adb-status .adb-dot{width:.6em;height:.6em;border-radius:50%;background:var(--adb-muted);flex:0 0 auto}' +
				'#adb-status .adb-state[data-state="enabled"] .adb-dot{background:var(--adb-ok)}' +
				'#adb-status .adb-state[data-state="paused"] .adb-dot{background:var(--adb-warn)}' +
				'#adb-status .adb-state[data-state="processing"] .adb-dot{background:var(--adb-info)}' +
				'#adb-status .adb-state[data-state="error"] .adb-dot{background:var(--adb-err)}' +
				'#adb-status .adb-title{font-weight:bold;margin-bottom:.6em}' +
				'#adb-status .adb-chips{display:flex;flex-wrap:wrap;gap:.35em}' +
				'#adb-status .adb-chip{font-size:.85em;padding:.15em .6em;border-radius:6px;border:1px solid transparent}' +
				'#adb-status .adb-chip-on{background:var(--adb-ok-bg);color:var(--adb-ok)}' +
				'#adb-status .adb-chip-off{color:var(--adb-muted);border-color:var(--adb-card-border)}' +
				'#adb-status .adb-chip-feed{background:var(--adb-info-bg);color:var(--adb-info)}' +
				'#adb-status .adb-mark{margin-right:.35em}' +
				'#adb-status .adb-key{color:var(--adb-muted)}' +
				'#adb-status .adb-mono{font-family:monospace;word-break:break-all}' +
				'#adb-status .adb-stack{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:.25em .6em}' +
				'#adb-status .adb-stack .adb-full{grid-column:1/-1}' +
				'#adb-map-wrap.adb-basic-mode .adb-adv-only,#adb-map-wrap.adb-basic-mode .cbi-tabmenu,' +
				['#cbi-adblock-global-_gen_sub', '#cbi-adblock-global-adb_feed', '#cbi-adblock-global-adb_safesearchlist', '#cbi-adblock-global-adb_trigger', '#cbi-adblock-global-adb_triggerdelay', '#cbi-adblock-global-adb_tld', '#cbi-adblock-global-adb_report', '#cbi-adblock-global-adb_mail', '#cbi-adblock-global-adb_mailreceiver'].map(sel => `#adb-map-wrap.adb-basic-mode ${sel},#adb-map-wrap.adb-basic-mode [data-field="cbid.adblock.global.${sel.slice(20)}"]`).join(',') +
				'{display:none!important}'
			]);

			return E('div', { 'class': 'cbi-section', 'id': 'adb-status' }, [
				style,
				E('div', { 'class': 'adb-grid' }, [
					E('div', { 'class': 'adb-card' }, [
						E('div', { 'class': 'adb-label' }, [_('Status')]),
						E('div', {
							'class': initEnabled ? 'adb-state spinning' : 'adb-state',
							'id': 'status',
							'data-state': initEnabled ? '' : 'disabled'
						}, [
							E('span', { 'class': 'adb-dot' }),
							E('span', { 'class': 'adb-value', 'id': 'state' }, [initEnabled ? '-' : formatStateLabel('disabled')])
						]),
						E('div', { 'class': 'adb-sub adb-adv-only' }, [
							_('Version'), ': ', E('span', { 'id': 'versions' }, ['-'])
						])
					]),
					E('div', { 'class': 'adb-card' }, [
						E('div', { 'class': 'adb-label' }, [
							E('span', {}, [_('Subscribe Rules Data')]),
							E('button', {
								'type': 'button',
								'class': 'btn cbi-button cbi-button-action adb-mini-btn',
								'id': 'btn_quick_refresh',
								'click': handleQuickRefresh
							}, [_('Refresh Data')])
						]),
						E('div', { 'class': 'adb-dom-row' }, [
							E('span', { 'class': 'adb-value', 'id': 'domains' }, [initEnabled ? '-' : '0']),
							E('span', { 'class': 'adb-sub', 'id': 'refresh_msg', 'style': 'margin-top:0;font-weight:bold;' }, [''])
						]),
						E('div', { 'class': 'adb-sub adb-adv-only' }, [
							_('Backup'), ': ', E('span', { 'id': 'backup' }, ['-'])
						])
					]),
					E('div', { 'class': 'adb-card' }, [
						E('div', { 'class': 'adb-label' }, [_('Last Update Checked')]),
						E('div', { 'class': 'adb-value', 'id': 'last' }, ['-']),
						E('div', { 'class': 'adb-sub adb-adv-only', 'id': 'last_sub' }, ['-'])
					])
				]),
				E('div', { 'class': 'adb-adv-only', 'id': 'adb-adv-status' }, [
					E('div', { 'class': 'adb-grid' }, [
						E('div', { 'class': 'adb-card' }, [
							E('div', { 'class': 'adb-title' }, [_('DNS Backend')]),
							E('div', { 'class': 'adb-stack', 'id': 'backend' }, ['-'])
						]),
						E('div', { 'class': 'adb-card' }, [
							E('div', { 'class': 'adb-title' }, [_('Run Interfaces')]),
							E('div', { 'class': 'adb-stack', 'id': 'ifaces' }, ['-'])
						]),
						E('div', { 'class': 'adb-card' }, [
							E('div', { 'class': 'adb-title' }, [_('System Info')]),
							E('div', { 'class': 'adb-stack', 'id': 'sys' }, ['-'])
						])
					]),
					E('div', { 'class': 'adb-card adb-block' }, [
						E('div', { 'class': 'adb-title' }, [_('Active Feeds')]),
						E('div', { 'class': 'adb-chips', 'id': 'feeds' }, ['-'])
					]),
					E('div', { 'class': 'adb-card adb-block' }, [
						E('div', { 'class': 'adb-title' }, [_('Run Flags')]),
						E('div', { 'class': 'adb-chips', 'id': 'flags' }, ['-'])
					]),
					E('div', { 'class': 'adb-card adb-block' }, [
						E('div', { 'class': 'adb-title' }, [_('Run Information')]),
						E('div', { 'class': 'adb-stack', 'id': 'run' }, ['-'])
					])
				])
			]);
		};

		/*
			load feeds from custom.feeds or default adblock.feeds
		*/
		let feeds = null;
		if (result[0]?.trim()) {
			try { feeds = JSON.parse(result[0]); }
			catch (e) { Common.notify(_('Unable to parse the custom feed file!'), 'error'); }
		}
		if (!feeds && result[1]?.trim()) {
			try { feeds = JSON.parse(result[1]); }
			catch (e) { Common.notify(_('Unable to parse the default feed file!'), 'error'); }
		}

		const restartNote = '<em style="color:#37c;font-weight:bold;">' + _('Changes on this tab needs an adblock service restart to take effect.') + '</em><hr style="width: 200px; height: 1px;" />';
		const addSectionNote = (tab, name, extra) => {
			const opt = s.taboption(tab, form.DummyValue, name);
			opt.rawhtml = true;
			opt.default = (extra || restartNote);
		};

		/*
			settings section
		*/
		s = m.section(form.NamedSection, 'global', 'adblock', _('Settings'));
		s.addremove = false;
		s.tab('general', _('General Settings'));
		s.tab('feeds', _('Feed Selection'));
		s.tab('adv_dns', _('Advanced DNS Settings'));
		s.tab('additional', _('Additional Settings'));
		s.tab('firewall', _('Firewall Settings'));
		s.tab('adv_report', _('Advanced Report Settings'));
		s.tab('adv_email', _('Advanced E-Mail Settings'));

		/*
			general settings (basic + advanced)
		*/
		o = s.taboption('general', form.Flag, 'adb_enabled', _('Enabled'), _('Enable the adblock service.'));
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'adb_block_cnshort', _('Block CNshort APP and Website'), _('Block mainstream domestic short-video apps and websites (Douyin, Kuaishou, Xigua, Weishi, etc.).'));
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'adb_safesearch', _('Enable SafeSearch'), _('Enforcing SafeSearch for google, bing, brave, duckduckgo, yandex, youtube and pixabay.'));
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('general', form.MultiValue, 'adb_safesearchlist', _('Limit SafeSearch'), _('Limit SafeSearch to certain providers.'));
		o.depends('adb_safesearch', '1');
		['google', 'bing', 'brave', 'duckduckgo', 'yandex', 'youtube', 'pixabay'].forEach(v => o.value(v));
		o.rmempty = true;

		o = s.taboption('general', form.Flag, 'adb_cron_mode', _('Enable automatic update rules'), _('Automatically fetch and update subscribed blocklist rules on schedule when enabled.'));
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('general', form.ListValue, 'adb_time_update', _('Update time (every day)'));
		for (let hr = 0; hr <= 23; hr++) o.value(String(hr), hr + ':00');
		o.default = '6';
		o.depends('adb_cron_mode', '1');
		o.rmempty = true;

		o = s.taboption('general', form.DynamicList, 'adb_urls', _('Anti-AD Rules Subscribe'), _('AdGuardHome / Host / DNSMASQ / Domain rules auto-convert'));
		o.value(Common.URL_HEIDAI, '217heidai AdBlock Lite (' + Common.URL_HEIDAI + ')');
		o.value(Common.URL_ANTIAD, 'anti-AD Domains (' + Common.URL_ANTIAD + ')');
		o.value('https://cdn.jsdelivr.net/gh/217heidai/adblockfilters@main/rules/adblockdomain.txt', '217heidai AdBlock Full');
		o.value('https://adguardteam.github.io/AdGuardSDNSFilter/Filters/filter.txt', 'AdGuard DNS Filter');
		o.default = [Common.URL_HEIDAI, Common.URL_ANTIAD];
		o.placeholder = 'https://example.com/rules.txt';
		o.optional = true;
		o.rmempty = true;
		o.validate = function (section_id, value) {
			if (!value) return true;
			return value.trim().match(/^https?:\/\/[A-Za-z0-9[\]/.?&+_@%=:~#-]+$/) ? true : _('Protocol/URL format not supported');
		};

		o = s.taboption('general', form.Flag, 'adb_advanced', _('Show Advanced Settings'), _('Show advanced options such as DNS backend, startup trigger, download parameters, firewall policies, DNS report and custom feed editor.'));
		o.default = '0';
		o.rmempty = false;
		o.onchange = function (ev, section_id, value) {
			syncAdvancedMode(value === '1');
		};

		addSectionNote('general', '_gen_sub', '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + _('Changes on this tab needs an adblock service restart to take effect.') + '</em>');

		if (L.isObject(feeds) && Object.keys(feeds).length) {
			o = s.taboption('general', form.MultiValue, 'adb_feed', _('Blocklist Feed'), _('Optional additional built-in or custom feeds to merge alongside Subscription URLs above.'));
			for (const feed of Object.keys(feeds)) {
				const size = String(feeds[feed]?.size ?? '').trim() || '-';
				const descr = String(feeds[feed]?.descr ?? '').trim() || '-';
				o.value(feed.trim(), `${feed.trim()} (${size}, ${descr})`);
			}
			o.optional = true;
			o.rmempty = true;
		}

		o = s.taboption('general', widgets.NetworkSelect, 'adb_trigger', _('Startup Trigger Interface'), _('List of available network interfaces to trigger the adblock start.'));
		o.multiple = true;
		o.nocreate = true;
		o.rmempty = true;

		o = s.taboption('general', form.Value, 'adb_triggerdelay', _('Trigger Delay'), _('Additional trigger delay in seconds before adblock processing begins.'));
		o.placeholder = '5';
		o.datatype = 'range(1,300)';
		o.rmempty = true;

		o = s.taboption('general', form.Flag, 'adb_tld', _('TLD Compression'), _('The top level domain compression removes thousands of needless host entries from the final DNS blocklist.'));
		o.default = '1';
		o.rmempty = true;

		o = s.taboption('general', form.Flag, 'adb_report', _('DNS Report'), _('Gather DNS related network traffic via tcpdump and provide a DNS Report on demand. This needs the additional \'tcpdump\' or \'tcpdump-mini\' package installation and a full adblock service restart to take effect.'));
		o.rmempty = false;

		o = s.taboption('general', form.Flag, 'adb_mail', _('E-Mail Notification'), _('Send adblock related notification e-mails. This needs the additional \'msmtp\' package installation.'));
		o.rmempty = false;

		o = s.taboption('general', form.Value, 'adb_mailreceiver', _('E-Mail Receiver Address'), _('Receiver address for adblock notification e-mails.'));
		o.depends('adb_mail', '1');
		o.placeholder = 'name@example.com';
		o.rmempty = true;

		/*
			additional settings tab
		*/
		addSectionNote('additional', '_add_sub');

		o = s.taboption('additional', form.Flag, 'adb_debug', _('Verbose Debug Logging'), _('Enable verbose debug logging in case of any processing errors.'));
		o.rmempty = false;

		o = s.taboption('additional', form.ListValue, 'adb_cores', _('CPU Cores'), _('Limit the cpu cores used by adblock to save RAM, autodetected by default.'));
		['1', '2', '4', '8', '16'].forEach(v => o.value(v));
		o.placeholder = _('-- default --');
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('additional', form.ListValue, 'adb_nicelimit', _('Nice Level'), _('The selected priority will be used for adblock background processing.'));
		[['-20', _('Highest Priority')], ['-10', _('High Priority')], ['0', _('Normal Priority')], ['10', _('Less Priority')], ['19', _('Least Priority')]].forEach(p => o.value(p[0], p[1]));
		o.default = '0';
		o.placeholder = _('-- default --');
		o.create = true;
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('additional', form.Value, 'adb_basedir', _('Base Directory'), _('Base working directory during adblock processing.'));
		o.placeholder = '/tmp';
		o.rmempty = true;

		o = s.taboption('additional', form.Value, 'adb_backupdir', _('Backup Directory'), _('Target directory for blocklist backups.'));
		o.placeholder = '/tmp/adblock-backup';
		o.rmempty = true;

		o = s.taboption('additional', form.ListValue, 'adb_fetchcmd', _('Download Utility'), _('List of supported and fully pre-configured download utilities.'));
		['uclient-fetch', 'wget', 'curl'].forEach(v => o.value(v));
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('additional', form.Value, 'adb_fetchparm', _('Download Parameters'), _('Override the pre-configured download options for the selected download utility. The output flag, e.g. \'-o\' for curl or \'-O\' for wget, must be the last parameter.'));
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('additional', form.ListValue, 'adb_fetchretry', _('Download Retries'), _('Number of download attempts in case of an error (not supported by uclient-fetch).'));
		['1', '3', '5', '10', '20'].forEach(v => o.value(v));
		o.default = '5';
		o.placeholder = _('-- default --');
		o.create = true;
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('additional', form.Flag, 'adb_fetchinsecure', _('Download Insecure'), _('Don\'t check SSL server certificates during download.'));
		o.default = '0';
		o.rmempty = true;

		/*
			firewall settings tab
		*/
		const dnsUnfilteredV4 = [
			['223.5.5.5', _('AliDNS (223.5.5.5)')],
			['119.29.29.29', _('DNSPod (119.29.29.29)')],
			['114.114.114.114', _('114DNS (114.114.114.114)')],
			['180.76.76.76', _('Baidu DNS (180.76.76.76)')],
			['94.140.14.140', _('AdGuard (unfiltered)')],
			['1.1.1.1', _('Cloudflare (unfiltered)')],
			['9.9.9.10', _('Quad9 (unfiltered)')]
		];
		const dnsUnfilteredV6 = [
			['2400:3200::1', _('AliDNS IPv6')],
			['2402:4e00::', _('DNSPod IPv6')],
			['2a10:50c0::1:ff', _('AdGuard (unfiltered)')],
			['2606:4700:4700::1111', _('Cloudflare (unfiltered)')],
			['2620:fe::10', _('Quad9 (unfiltered)')]
		];
		const dnsFilteredV4 = [
			['114.114.115.115', _('114DNS (safe)')],
			['114.114.114.110', _('114DNS (family)')],
			['94.140.14.14', _('AdGuard (default)')],
			['94.140.14.15', _('AdGuard (family)')],
			['1.1.1.2', _('Cloudflare (malware)')],
			['1.1.1.3', _('Cloudflare (malware+family)')],
			['9.9.9.9', _('Quad9 (malware)')]
		];
		const dnsFilteredV6 = [
			['2a10:50c0::ad1:ff', _('AdGuard (default)')],
			['2a10:50c0::bad1:ff', _('AdGuard (family)')],
			['2606:4700:4700::1112', _('Cloudflare (malware)')],
			['2606:4700:4700::1113', _('Cloudflare (malware+family)')],
			['2620:fe::fe', _('Quad9 (malware)')]
		];
		const addDnsOpt = (name, title, desc, dep, dtype, list, defVal) => {
			const opt = s.taboption('firewall', form.Value, name, title, desc);
			opt.depends(dep, '1');
			opt.datatype = dtype;
			list.forEach(r => opt.value(r[0], r[1]));
			opt.default = defVal;
			opt.rmempty = true;
		};

		addSectionNote('firewall', '_fw_sub1', restartNote + '<em style="color:#37c;font-weight:bold;">' + _('External Unfiltered DNS Policy (MAC-/Interface‑based DNS bypass)') + '</em>');

		o = s.taboption('firewall', form.Flag, 'adb_nftallow', _('Enable Unfiltered DNS Routing'), _('Routes selected MACs or interfaces to an unfiltered external DNS resolver, bypassing local adblock.'));
		o.rmempty = false;

		o = s.taboption('firewall', form.DynamicList, 'adb_nftmacallow', _('MAC DNS Filter Targets'), _('Devices with listed MAC addresses will always use the configured unfiltered DNS server.'));
		o.depends('adb_nftallow', '1');
		o.datatype = 'macaddr';
		o.placeholder = '00:11:22:33:44:55';
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('firewall', widgets.DeviceSelect, 'adb_nftdevallow', _('Interface DNS Filter Targets'), _('Entire interfaces or VLANs will be routed to the unfiltered DNS server.'));
		o.depends('adb_nftallow', '1');
		o.multiple = true;
		o.nocreate = true;
		o.optional = true;
		o.rmempty = true;

		addDnsOpt('adb_allowdnsv4', _('IPv4 DNS Resolver'), _('External IPv4 DNS resolver applied to MACs and interfaces using the unfiltered DNS policy.'), 'adb_nftallow', 'ip4addr("nomask")', dnsUnfilteredV4, '223.5.5.5');
		addDnsOpt('adb_allowdnsv6', _('IPv6 DNS Resolver'), _('External IPv6 DNS resolver applied to MACs and interfaces using the unfiltered DNS policy.'), 'adb_nftallow', 'ip6addr("nomask")', dnsUnfilteredV6, '2400:3200::1');

		addSectionNote('firewall', '_fw_sub2', '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + _('External Filtered DNS Policy (MAC-/Interface‑based DNS bypass)') + '</em>');

		o = s.taboption('firewall', form.Flag, 'adb_nftblock', _('Enable Filtered DNS Routing'), _('Routes selected MACs or interfaces to a filtered external DNS resolver, bypassing local adblock.'));
		o.rmempty = false;

		o = s.taboption('firewall', form.DynamicList, 'adb_nftmacblock', _('MAC DNS Filter Targets'), _('Devices with listed MAC addresses will always use the configured filtered DNS server.'));
		o.depends('adb_nftblock', '1');
		o.datatype = 'macaddr';
		o.placeholder = '00:11:22:33:44:55';
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('firewall', widgets.DeviceSelect, 'adb_nftdevblock', _('Interface DNS Filter Targets'), _('Entire interfaces or VLANs will be routed to the filtered DNS server.'));
		o.depends('adb_nftblock', '1');
		o.multiple = true;
		o.nocreate = true;
		o.optional = true;
		o.rmempty = true;

		addDnsOpt('adb_blockdnsv4', _('IPv4 DNS Resolver'), _('External IPv4 DNS resolver applied to MACs and interfaces using the filtered DNS policy.'), 'adb_nftblock', 'ip4addr("nomask")', dnsFilteredV4, '114.114.115.115');
		addDnsOpt('adb_blockdnsv6', _('IPv6 DNS Resolver'), _('External IPv6 DNS resolver applied to MACs and interfaces using the filtered DNS policy.'), 'adb_nftblock', 'ip6addr("nomask")', dnsFilteredV6, '2a10:50c0::ad1:ff');

		addSectionNote('firewall', '_fw_sub3', '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + _('External Remote DNS Policy (temporary MAC‑based remote DNS bypass)') + '</em>');

		o = s.taboption('firewall', form.Flag, 'adb_nftremote', _('Enable Remote DNS Routing'), _('Allows temporary access to an unfiltered external DNS resolver, bypassing local adblock.'));
		o.rmempty = false;

		o = s.taboption('firewall', form.DynamicList, 'adb_nftmacremote', _('MAC Remote Filter Targets'), _('Listed MAC addresses are allowed to use the remote DNS bypass.'));
		o.depends('adb_nftremote', '1');
		o.datatype = 'macaddr';
		o.placeholder = '00:11:22:33:44:55';
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('firewall', form.Value, 'adb_nftremotetimeout', _('Remote DNS Timeout'), _('Time limit in minutes for using the remote DNS bypass per listed MAC address.'));
		o.depends('adb_nftremote', '1');
		o.datatype = 'range(1,300)';
		[['5', _('5 minutes')], ['10', _('10 minutes')], ['15', _('15 minutes')], ['30', _('30 minutes')], ['60', _('60 minutes')]].forEach(p => o.value(p[0], p[1]));
		o.default = '15';
		o.rmempty = true;

		addDnsOpt('adb_remotednsv4', _('IPv4 Remote DNS Resolver'), _('External IPv4 DNS resolver applied to MACs using the unfiltered remote DNS policy.'), 'adb_nftremote', 'ip4addr("nomask")', dnsUnfilteredV4, '223.5.5.5');
		addDnsOpt('adb_remotednsv6', _('IPv6 Remote DNS Resolver'), _('External IPv6 DNS resolver applied to MACs using the unfiltered remote DNS policy.'), 'adb_nftremote', 'ip6addr("nomask")', dnsUnfilteredV6, '2400:3200::1');

		o = s.taboption('firewall', form.DummyValue, '_fw_qr', _('QRCode for Remote Access'));
		o.rawhtml = true;
		o.default = uqr.renderSVG(`${window.location.protocol}//${window.location.host}/cgi-bin/adblock`, {
			pixelSize: 3, margin: 1, ecLevel: 'M', whiteColor: 'white', blackColor: 'black'
		});

		addSectionNote('firewall', '_fw_sub4', '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + _('External DNS Bridge (Zero‑Downtime during DNS Restarts)') + '</em>');

		o = s.taboption('firewall', form.Flag, 'adb_nftbridge', _('Enable DNS Bridge'), _('Enables a temporary DNS bridge to an external DNS resolver during local DNS restarts.'));
		o.rmempty = false;

		addDnsOpt('adb_bridgednsv4', _('IPv4 DNS Resolver'), _('External IPv4 DNS resolver used during bridging.'), 'adb_nftbridge', 'ip4addr("nomask")', dnsUnfilteredV4.concat(dnsFilteredV4), '223.5.5.5');
		addDnsOpt('adb_bridgednsv6', _('IPv6 DNS Resolver'), _('External IPv6 DNS resolver used during bridging.'), 'adb_nftbridge', 'ip6addr("nomask")', dnsUnfilteredV6.concat(dnsFilteredV6), '2400:3200::1');

		addSectionNote('firewall', '_fw_sub5', '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + _('Local DNS Enforcement') + '</em>');

		o = s.taboption('firewall', form.Flag, 'adb_nftforce', _('Force Local DNS'), _('Redirect all local DNS queries from specified LAN zones to the local DNS resolver, applies to UDP and TCP protocol.'));
		o.rmempty = false;

		o = s.taboption('firewall', widgets.DeviceSelect, 'adb_nftdevforce', _('Forced Devices/VLANs'), _('Firewall LAN Devices/VLANs that should be forced locally.'));
		o.depends('adb_nftforce', '1');
		o.multiple = true;
		o.nocreate = true;
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('firewall', form.DynamicList, 'adb_nftportforce', _('Forced Ports'), _('Firewall ports that should be forced locally.'));
		o.depends('adb_nftforce', '1');
		o.nocreate = false;
		o.datatype = 'port';
		['53', '853', '5353'].forEach(v => o.value(v));
		o.rmempty = true;

		/*
			advanced dns settings tab
		*/
		addSectionNote('adv_dns', '_dns_sub');

		o = s.taboption('adv_dns', form.ListValue, 'adb_dns', _('DNS Backend'), _('List of supported DNS backends.'));
		[['dnsmasq', _('dnsmasq')], ['unbound', _('unbound')], ['named', _('bind')], ['smartdns', _('smartdns')], ['kresd', _('kresd')], ['raw', _('raw')]].forEach(p => o.value(p[0], p[1]));
		o.placeholder = _('-- default --');
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Value, 'adb_dnsinstance', _('DNS Instance'), _('Set the dns backend instance used by adblock.'));
		o.depends('adb_dns', 'dnsmasq');
		o.depends('adb_dns', 'smartdns');
		o.datatype = 'uinteger';
		o.placeholder = '0';
		o.default = '0';
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Flag, 'adb_dnsshift', _('Shift DNS Blocklist'), _('Shift the final DNS blocklist to the backup directory and only set a soft link to this file in memory. As long as your backup directory resides on an external drive, enable this option to save memory.'));
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Flag, 'adb_dnsflush', _('Flush DNS Cache'), _('Empty the DNS cache before adblock processing starts to reduce the memory consumption.'));
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Value, 'adb_lookupdomain', _('DNS Lookup Domain'), _('Domain to check for a successful DNS backend restart.'));
		o.placeholder = 'localhost';
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Value, 'adb_dnsdir', _('DNS Directory'), _('Overwrite the default target directory for the generated blocklist.'));
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Value, 'adb_dnstimeout', _('DNS Restart Timeout'), _('Timeout to wait for a successful DNS backend restart.'));
		o.placeholder = '30';
		o.datatype = 'range(5,60)';
		o.rmempty = true;

		o = s.taboption('adv_dns', form.Flag, 'adb_jail', _('Jail Mode'), _('Only domains on the allowlist are permitted, all other DNS requests are rejected.'));
		o.rmempty = true;

		/*
			advanced report settings tab
		*/
		addSectionNote('adv_report', '_rep_sub');

		o = s.taboption('adv_report', widgets.DeviceSelect, 'adb_repiface', _('Report Interface'), _('List of available network devices used by tcpdump.'));
		o.nocreate = false;
		o.rmempty = true;

		o = s.taboption('adv_report', form.Value, 'adb_reportdir', _('Report Directory'), _('Target directory for DNS related report files.'));
		o.placeholder = '/tmp/adblock-report';
		o.rmempty = true;

		o = s.taboption('adv_report', form.Value, 'adb_repchunkcnt', _('Report Chunk Count'), _('Report chunk count used by tcpdump.'));
		o.placeholder = '5';
		o.datatype = 'range(1,10)';
		o.rmempty = true;

		o = s.taboption('adv_report', form.Value, 'adb_repchunksize', _('Report Chunk Size'), _('Report chunk size used by tcpdump in MByte.'));
		o.placeholder = '1';
		o.datatype = 'range(1,10)';
		o.rmempty = true;

		o = s.taboption('adv_report', form.DynamicList, 'adb_repport', _('Report Ports'), _('The list of ports used by tcpdump.'));
		o.datatype = 'port';
		o.placeholder = '53';
		o.optional = true;
		o.rmempty = true;

		o = s.taboption('adv_report', form.Value, 'adb_repfilter', _('Report Filter'), _('Optional tcpdump filter expression, logically ANDed to the internal port filter.'));
		o.placeholder = 'not net 10.0.0.0/24';
		o.optional = true;
		o.rmempty = true;
		o.validate = function (section_id, value) {
			return (!value || /^[a-zA-Z0-9 \t.:/()[\]!&|<>=+*%\\-]+$/.test(value))
				? true
				: _('Invalid characters in the tcpdump filter expression!');
		};

		o = s.taboption('adv_report', form.Flag, 'adb_represolve', _('Resolve IPs'), _('Resolve reporting IP addresses by using reverse DNS (PTR) lookups.'));
		o.rmempty = true;

		o = s.taboption('adv_report', form.Flag, 'adb_map', _('GeoIP Map'), _('Enable a GeoIP map that shows the geographical location of the blocked domains.'));
		o.optional = true;
		o.rmempty = true;

		/*
			advanced email settings tab
		*/
		addSectionNote('adv_email', '_mail_sub');

		o = s.taboption('adv_email', form.Value, 'adb_mailsender', _('E-Mail Sender Address'), _('Sender address for adblock notification E-Mails.'));
		o.placeholder = 'no-reply@adblock';
		o.rmempty = true;

		o = s.taboption('adv_email', form.Value, 'adb_mailtopic', _('E-Mail Topic'), _('Topic for adblock notification E-Mails.'));
		o.placeholder = 'adblock notification';
		o.rmempty = true;

		o = s.taboption('adv_email', form.Value, 'adb_mailprofile', _('E-Mail Profile'), _('Profile used by \'msmtp\' for adblock notification E-Mails.'));
		o.placeholder = 'adb_notify';
		o.rmempty = true;

		/*
			extended category feed selection tab
		*/
		addSectionNote('feeds', '_feeds_sub', '<em style="color:#37c;font-weight:bold;">' + _('Changes on this tab needs an adblock service reload to take effect.') + '</em>');

		const categories = result[2] ? result[2].trim().split('\n') : [];
		[
			['_feeds2', _('Hagezi List Selection'), 'adb_hag_feed', 'hag'],
			['_feeds3', _('IPFire List Selection'), 'adb_ipf_feed', 'ipf'],
			['_feeds4', _('StevenBlack List Selection'), 'adb_stb_feed', 'stb'],
			['_feeds5', _('UTCapitole Archive Selection'), 'adb_utc_feed', 'utc']
		].forEach(function (entry) {
			addSectionNote('feeds', entry[0], '<hr style="width: 200px; height: 1px;" /><em style="color:#37c;font-weight:bold;">' + entry[1] + '</em>');
			const catOpt = s.taboption('feeds', form.DynamicList, entry[2], _('Categories'));
			for (const line of categories) {
				const cat = line.match(/^(\w+);(.*?)(?:;(.*))?$/);
				if (!cat || cat[1].trim() !== entry[3]) continue;
				cat[3] !== undefined ? catOpt.value(cat[3].trim(), cat[2].trim()) : catOpt.value(cat[2].trim());
			}
			catOpt.optional = true;
			catOpt.rmempty = true;
		});

		/*
			action buttons
		*/
		s = m.section(form.NamedSection, 'global');
		s.render = function () {
			return E('div', { 'class': 'cbi-page-actions' }, [
				E('button', {
					'class': 'btn cbi-button cbi-button-negative important',
					'style': 'float:none;margin-right:.4em;',
					'click': () => handleAction('stop')
				}, [_('Stop')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-apply important adb-adv-only',
					'style': 'float:none;margin-right:.4em;',
					'id': 'btn_suspend',
					'click': () => handleAction('suspend')
				}, [_('Suspend')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-action important adb-adv-only',
					'style': 'float:none;margin-right:.4em;',
					'click': () => handleAction('reload')
				}, [_('Save & Reload')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive important',
					'style': 'float:none',
					'click': () => handleAction('restart')
				}, [_('Save & Restart')])
			]);
		};

		return m.render().then(function (mapEl) {
			mapEl.id = 'adb-map-wrap';
			const isAdv = uci.get('adblock', 'global', 'adb_advanced') === '1';
			mapEl.classList.toggle('adb-basic-mode', !isAdv);
			Common.syncNav(isAdv);
			return mapEl;
		});
	},
	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
