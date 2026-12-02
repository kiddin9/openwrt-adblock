'use strict';
'require baseclass';
'require fs';
'require ui';
'require uci';

const maxListSize = 100000;

function resetScroll() {
	document.body.scrollTop = document.documentElement.scrollTop = 0;
}

function notify(message, type) {
	document.querySelectorAll('.adblock-notification').forEach(function (node) {
		node.parentNode?.removeChild(node);
	});
	return ui.addNotification(null, E('p', message), type || 'info', 'adblock-notification');
}

function syncNav(show) {
	const enabled = (show !== undefined)
		? Boolean(show)
		: (uci.get('adblock', 'global', 'adb_advanced') === '1');
	const apply = function () {
		['feeds', 'dnsreport'].forEach(function (slug) {
			if (!enabled && window.location.pathname.endsWith('/' + slug)) {
				return;
			}
			document.querySelectorAll('a[href$="/adblock/' + slug + '"]').forEach(function (a) {
				const tabList = a.closest('#tabmenu, .tabs');
				if (tabList) {
					(a.closest('li') || a).style.display = enabled ? '' : 'none';
				}
			});
		});
	};
	apply();
	requestAnimationFrame(apply);
	setTimeout(apply, 60);
}

function createListView(opts) {
	let notMsg = false;

	function saveList(applyNow) {
		const raw = (document.querySelector('textarea').value || '').replace(/\r\n?/g, '\n');
		let out = '';
		if (opts.parse) {
			const parsed = opts.parse(raw);
			if (parsed.error) {
				resetScroll();
				notify(parsed.error, 'warning');
				return Promise.resolve();
			}
			out = parsed.content;
		} else {
			const val = raw.trim().toLowerCase().replace(/[^a-z0-9.\-# \n]/g, '');
			out = val ? (val + '\n') : '';
		}
		return fs.write(opts.file, out).then(function () {
			document.querySelector('textarea').value = out;
			resetScroll();
			const enabled = uci.get('adblock', 'global', 'adb_enabled') === '1';
			if (applyNow && enabled && opts.applyAction) {
				return L.resolveDefault(fs.exec_direct('/etc/init.d/adblock', [opts.applyAction]), '').then(function () {
					notify(_(opts.appliedMsg), 'info');
				});
			}
			if (!notMsg) {
				notMsg = true;
				notify(_(opts.savedMsg), 'info');
			}
		}).catch(function (e) {
			resetScroll();
			notify(_('Unable to save modifications: %s').format(e.message), 'error');
		});
	}

	return L.view.extend({
		load: function () {
			return Promise.all([
				L.resolveDefault(fs.stat(opts.file), null).then(function (stat) {
					if (!stat) {
						const init = opts.initial || '';
						return fs.write(opts.file, init).then(() => [{ size: init.length }, init]);
					}
					return Promise.all([
						Promise.resolve(stat),
						L.resolveDefault(fs.read_direct(opts.file), '')
					]);
				}),
				uci.load('adblock').catch(() => 0)
			]);
		},

		render: function (res) {
			const listData = res[0] || [{ size: 0 }, ''];
			const tooBig = (listData[0]?.size || 0) >= maxListSize;

			syncNav();
			if (tooBig) {
				resetScroll();
				notify(_(opts.tooBigMsg), 'error');
			}
			return E('div', { 'class': 'cbi-section cbi-section-descr' }, [
				E('p', _(opts.descr)),
				E('textarea', {
					'style': 'width: 100% !important; padding: 5px; font-family: monospace; margin-top: .4em',
					'spellcheck': 'false',
					'wrap': 'off',
					'rows': 22,
					'placeholder': opts.placeholder || '',
					'readonly': tooBig ? 'readonly' : null,
					'input': function () { notMsg = false; }
				}, [listData[1] || ''])
			]);
		},

		handleSave: function () {
			return saveList(false);
		},

		handleSaveApply: function () {
			return saveList(true);
		},

		handleReset: null
	});
}

return baseclass.extend({
	URL_HEIDAI: 'https://cdn.jsdelivr.net/gh/217heidai/adblockfilters@main/rules/adblockdomainlite.txt',
	URL_ANTIAD: 'https://cdn.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-domains.txt',
	notify: notify,
	syncNav: syncNav,
	createListView: createListView
});
