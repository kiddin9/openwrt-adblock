'use strict';
'require dom';
'require view';
'require form';
'require fs';
'require ui';
'require uci';
'require view.adblock.common as Common';

const uploadFile = '/tmp/adblock.custom.feeds.upload';

function toSections(feeds) {
	const sections = [];
	let index = 0;

	for (const name of Object.keys(feeds ?? {})) {
		const feed = feeds[name];
		if (!L.isObject(feed) || !feed.url) continue;
		sections.push({
			'.name': 'feed%d'.format(index++),
			'name': name,
			'url': String(feed.url).trim()
		});
	}
	return sections;
}

function urlValid(val) {
	return Boolean(val && val.match(/^https?:\/\/[A-Za-z0-9[\]/.?&+_@%=:~#-]+$/));
}

function checkFeed(name, feed) {
	if (!name || !name.match(/^[A-Za-z0-9_]{2,32}$/)) return _('Invalid feed name: %s').format(name || '?');
	if (!L.isObject(feed) || !urlValid(String(feed.url ?? '').trim())) return _('Protocol/URL format not supported');
	return null;
}

function normalizeUpload(data) {
	if (!L.isObject(data) || Object.keys(data).length === 0) {
		return { error: _('The uploaded file is no valid custom feed file.') };
	}
	const cleaned = {};
	for (const rawName of Object.keys(data)) {
		const name = rawName.trim();
		const item = data[rawName];
		const url = L.isObject(item) ? String(item.url ?? '').trim() : '';
		const err = checkFeed(name, { url: url });
		if (err) return { error: err };
		cleaned[name] = { url: url };
	}
	return { feeds: cleaned };
}

function fromSections(map) {
	const feeds = {};
	const names = [];

	for (const section of map.data.sections('json', 'feed')) {
		const name = String(section.name ?? '').trim();
		const url = String(section.url ?? '').trim();
		if (!name && !url) continue;
		const err = checkFeed(name, { url: url });
		if (err) return { error: err };
		if (names.includes(name)) return { error: _('Duplicate feed name: %s').format(name) };
		names.push(name);
		feeds[name] = { url: url };
	}
	return { feeds: feeds };
}

function plainInput(option, placeholder) {
	if (placeholder) option.placeholder = placeholder;
	const renderWidget = option.renderWidget;
	option.renderWidget = function (...args) {
		const node = renderWidget.apply(this, args);
		const input = node?.querySelector?.('input');
		if (input) {
			input.setAttribute('autocomplete', 'off');
			input.setAttribute('autocorrect', 'off');
			input.setAttribute('autocapitalize', 'off');
			input.setAttribute('spellcheck', 'false');
		}
		return node;
	};
	return option;
}

function pruneDeletedFeeds(validFeeds) {
	const current = L.toArray(uci.get('adblock', 'global', 'adb_feed'));
	const filtered = current.filter(name => Object.prototype.hasOwnProperty.call(validFeeds, name));
	if (filtered.length !== current.length) {
		if (filtered.length > 0) {
			uci.set('adblock', 'global', 'adb_feed', filtered);
		} else {
			uci.unset('adblock', 'global', 'adb_feed');
		}
		return uci.save().then(() => Common.commitAdblockUci());
	}
	return Promise.resolve();
}

return view.extend({
	load: function () {
		return Promise.all([
			Common.loadCustomFeeds(),
			uci.load('adblock').catch(() => 0)
		]);
	},

	handleEdit: function (map, mapNode, ev) {
		if (ev === 'upload') {
			return ui.uploadFile(uploadFile).then(function () {
				return L.resolveDefault(fs.read_direct(uploadFile, 'json'), null).then(function (data) {
					const res = normalizeUpload(data);
					if (res.error) {
						return fs.remove(uploadFile).finally(function () {
							Common.notify(_('Upload of the custom feed file failed: %s').format(res.error), 'error');
						});
					}
					return fs.write(Common.feedFile, JSON.stringify(res.feeds, null, '	') + '\n').then(function () {
						return fs.remove(uploadFile).finally(function () {
							location.reload();
						});
					});
				});
			}).catch(function () { });
		}

		if (ev === 'download') {
			return fs.read_direct(Common.feedFile, 'blob').then(function (blob) {
				const url = window.URL.createObjectURL(blob);
				const date = new Date();
				const name = 'adblock.custom.feeds_%04d-%02d-%02d.json'.format(date.getFullYear(), date.getMonth() + 1, date.getDate());
				const link = E('a', { 'style': 'display:none', 'href': url, 'download': name });
				document.body.appendChild(link);
				link.click();
				document.body.removeChild(link);
				window.URL.revokeObjectURL(url);
			}).catch(function () { });
		}

		if (ev === 'restore') {
			return fs.write(Common.feedFile, JSON.stringify(Common.DEFAULT_FEEDS, null, '	') + '\n').then(function () {
				const cur = L.toArray(uci.get('adblock', 'global', 'adb_feed'));
				if (cur.length === 0) {
					uci.set('adblock', 'global', 'adb_feed', Object.keys(Common.DEFAULT_FEEDS));
					return uci.save().then(() => Common.commitAdblockUci());
				}
			}).then(function () {
				location.reload();
			});
		}

		if (ev === 'clear') {
			return fs.write(Common.feedFile, '{}\n').then(function () {
				return pruneDeletedFeeds({});
			}).then(function () {
				location.reload();
			});
		}

		return dom.callClassMethod(mapNode, 'save').then(function () {
			const result = fromSections(map);
			if (result.error) {
				Common.notify(_('Unable to save modifications: %s').format(result.error), 'error');
				return;
			}
			return fs.write(Common.feedFile, JSON.stringify(result.feeds, null, '	') + '\n')
				.then(() => pruneDeletedFeeds(result.feeds))
				.then(function () {
					if (ev === 'apply' && uci.get('adblock', 'global', 'adb_enabled') === '1') {
						return L.resolveDefault(fs.exec_direct('/etc/init.d/adblock', ['reload']), '').then(function () {
							Common.notify(_('Custom feed file saved and rules reload started.'), 'info');
						});
					}
					Common.notify(_('Custom feed file saved.'), 'info');
				});
		}).catch(function () { });
	},

	render: function (res) {
		const feeds = L.isObject(res?.[0]) ? res[0] : {};
		const empty = Object.keys(feeds).length === 0;
		let m, s, o, mapNode;

		m = new form.JSONMap(
			{ 'feed': toSections(feeds) },
			_('Custom Feed Editor'),
			_('Manage blocklist rule sources in one place. Only a name and subscription URL are required — Domain, Hosts, AdGuard (||domain^), DNSMasq, SmartDNS and Clash rule formats are recognized and deduplicated automatically.')
		);

		s = m.section(form.TableSection, 'feed');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = false;
		s.nodescriptions = true;
		s.addbtntitle = _('Add Rule Source');

		o = plainInput(s.option(form.Value, 'name', _('Feed Name')), 'adguard_dns');
		o.width = '26%';
		o.rmempty = false;
		o.validate = function (section_id, value) {
			const v = String(value ?? '').trim();
			if (!v) return _('Empty field not allowed');
			if (!v.match(/^[A-Za-z0-9_]{2,32}$/)) return _('Use 2-32 letters, numbers or underscores');
			for (const section of this.map.data.sections('json', 'feed')) {
				if (section['.name'] !== section_id && String(section.name ?? '').trim() === v) {
					return _('Feed name already used');
				}
			}
			return true;
		};

		o = plainInput(s.option(form.Value, 'url', _('Subscription URL')), 'https://example.com/rules.txt');
		o.rmempty = false;
		o.validate = function (section_id, value) {
			const v = String(value ?? '').trim();
			if (!v) return _('Empty field not allowed');
			return urlValid(v) ? true : _('Protocol/URL format not supported');
		};

		s = m.section(form.NamedSection, 'global');
		s.render = L.bind(function () {
			return E('div', { 'class': 'cbi-page-actions' }, [
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'style': 'float:none;margin-right:.4em;',
					'disabled': empty ? 'disabled' : null,
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'download');
					})
				}, [_('Download')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'style': 'float:none;margin-right:.4em;',
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'upload');
					})
				}, [_('Upload')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-action',
					'style': 'float:none;margin-right:.4em;',
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'restore');
					})
				}, [_('Restore Defaults')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-negative',
					'style': 'float:none;margin-right:.4em;',
					'disabled': empty ? 'disabled' : null,
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'clear');
					})
				}, [_('Clear')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-action important',
					'style': 'float:none;margin-right:.4em;',
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'save');
					})
				}, [_('Save')]),
				E('button', {
					'class': 'btn cbi-button cbi-button-positive important',
					'style': 'float:none;',
					'click': ui.createHandlerFn(this, function () {
						return this.handleEdit(m, mapNode, 'apply');
					})
				}, [_('Save & Apply')])
			]);
		}, this);

		return m.render().then(function (el) {
			mapNode = el;
			const style = E('style', { 'type': 'text/css' }, [
				'.cbi-section-table input[type="text"]{width:100%!important;min-width:12em}'
			]);
			el.insertBefore(style, el.firstChild);
			Common.syncNav();
			return el;
		});
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
