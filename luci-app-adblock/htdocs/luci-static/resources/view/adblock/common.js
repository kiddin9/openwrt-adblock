'use strict';
'require baseclass';
'require fs';
'require ui';
'require uci';

const maxListSize = 100000;
const feedFile = '/etc/adblock/adblock.custom.feeds';

const DEFAULT_FEEDS = {
	adblockfilters: {
		url: 'https://cdn.jsdelivr.net/gh/217heidai/adblockfilters@main/rules/adblockdomainlite.txt'
	},
	anti_ad: {
		url: 'https://cdn.jsdelivr.net/gh/privacy-protection-tools/anti-AD@master/anti-ad-domains.txt'
	}
};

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
		['dnsreport'].forEach(function (slug) {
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

function loadCustomFeeds() {
	return L.resolveDefault(fs.stat(feedFile), null).then(function (stat) {
		if (!stat || stat.size === 0) {
			const raw = JSON.stringify(DEFAULT_FEEDS, null, '\t') + '\n';
			return L.resolveDefault(fs.write(feedFile, raw), null).then(function () {
				return Object.assign({}, DEFAULT_FEEDS);
			});
		}
		return L.resolveDefault(fs.read_direct(feedFile), '').then(function (txt) {
			if (!txt || !txt.trim()) return {};
			try {
				const parsed = JSON.parse(txt);
				return L.isObject(parsed) ? parsed : {};
			} catch (e) {
				return {};
			}
		});
	});
}

function commitAdblockUci() {
	return L.resolveDefault(fs.exec_direct('/sbin/uci', ['commit', 'adblock']), '').then(function () {
		if (ui.changes && typeof ui.changes.init === 'function') {
			L.resolveDefault(ui.changes.init(), null);
		}
		uci.unload('adblock');
		return uci.load('adblock').catch(() => 0);
	});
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
	feedFile: feedFile,
	DEFAULT_FEEDS: DEFAULT_FEEDS,
	notify: notify,
	syncNav: syncNav,
	loadCustomFeeds: loadCustomFeeds,
	commitAdblockUci: commitAdblockUci,
	createListView: createListView
});
