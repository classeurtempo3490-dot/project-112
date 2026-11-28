'use strict';

const MAX_IMAGES = 5;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_BUCKET = 'product-images';
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const config = window.APPSTACK_CONFIG || {};
const appMessage = document.querySelector('#appMessage');
const productList = document.querySelector('#productList');
const ownerProductList = document.querySelector('#ownerProductList');
const loginPanel = document.querySelector('#loginPanel');
const ownerPanel = document.querySelector('#ownerPanel');
const loginMessage = document.querySelector('#loginMessage');
const ownerMessage = document.querySelector('#ownerMessage');
const loginForm = document.querySelector('#loginForm');
const signupForm = document.querySelector('#signupForm');
const productForm = document.querySelector('#productForm');
const currencyInput = document.querySelector('#currency');
const priceInput = document.querySelector('#price');
const imageFilesInput = document.querySelector('#imageFiles');
let supabaseClient;
let ownerUser;
let signedInUser;
let products = [];
let currentEdit = null;
let verifiedToken;
let privateImageError = false;

function showMessage(element, message, kind = '') {
	element.textContent = message;
	element.classList.remove('error', 'success');
	if (kind) element.classList.add(kind);
}

function isConfigured() {
	return /^https:\/\/[a-zA-Z0-9-]+\.supabase\.co$/.test(config.supabaseUrl || '')
		&& Boolean(config.supabasePublishableKey)
		&& !config.supabasePublishableKey.includes('YOUR_');
}

function formatPrice(price, currency) {
	if (price == null) return 'Price not set';
	try {
		return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(price);
	} catch {
		return `${price} ${currency}`;
	}
}

function safeImageUrl(value) {
	try {
		const url = new URL(value);
		return url.protocol === 'https:' ? url.href : '';
	} catch {
		return '';
	}
}

function imageUrl(image) {
	return typeof image === 'string'
		? safeImageUrl(image)
		: safeImageUrl(image?.signedUrl || image?.url || '');
}

function createImage(images, title, className) {
	const url = images.map(imageUrl).find(Boolean);
	if (!url) {
		const placeholder = document.createElement('div');
		placeholder.className = 'product-image-placeholder';
		placeholder.textContent = 'No image';
		return placeholder;
	}
	const image = document.createElement('img');
	image.className = className || 'product-image';
	image.src = url;
	image.alt = title;
	image.loading = 'lazy';
	image.referrerPolicy = 'no-referrer';
	image.addEventListener('error', () => {
		const placeholder = document.createElement('div');
		placeholder.className = 'product-image-placeholder';
		placeholder.textContent = 'Image unavailable';
		image.replaceWith(placeholder);
	}, { once: true });
	return image;
}

function createEmpty(message) {
	const empty = document.createElement('div');
	empty.className = 'empty';
	const title = document.createElement('strong');
	title.textContent = message;
	empty.append(title);
	return empty;
}

function renderCatalog() {
	const term = document.querySelector('#search').value.trim().toLocaleLowerCase();
	const published = products.filter(product => product.status === 'published');
	const visible = published.filter(product => {
		const searchable = `${product.title} ${product.description || ''} ${product.sku || ''}`.toLocaleLowerCase();
		return searchable.includes(term);
	});
	productList.replaceChildren();
	document.querySelector('#catalogSummary').textContent =
		`${published.length} published product${published.length === 1 ? '' : 's'}`;

	if (!visible.length) {
		productList.append(createEmpty(term ? 'No matching products' : 'No products published yet'));
		return;
	}

	for (const product of visible) {
		const card = document.createElement('article');
		card.className = 'product-card';
		card.append(createImage(Array.isArray(product.images) ? product.images : [], product.title, 'product-image'));
		const content = document.createElement('div');
		content.className = 'product-content';
		const title = document.createElement('h3');
		title.className = 'product-title';
		title.textContent = product.title;
		content.append(title);
		if (product.description) {
			const description = document.createElement('p');
			description.className = 'product-description';
			description.textContent = product.description;
			content.append(description);
		}
		const price = document.createElement('div');
		price.className = 'product-price';
		price.textContent = formatPrice(product.price, product.currency);
		content.append(price);
		if (product.sku) {
			const sku = document.createElement('div');
			sku.className = 'sku';
			sku.textContent = `SKU: ${product.sku}`;
			content.append(sku);
		}
		card.append(content);
		productList.append(card);
	}
}

function renderOwnerProducts() {
	ownerProductList.replaceChildren();
	document.querySelector('#ownerProductCount').textContent = `(${products.length})`;
	if (!products.length) {
		ownerProductList.append(createEmpty('Your catalog is empty'));
		return;
	}

	for (const product of products) {
		const row = document.createElement('article');
		row.className = 'owner-row';
		row.append(createImage(Array.isArray(product.images) ? product.images : [], product.title, 'product-image'));
		const details = document.createElement('div');
		const title = document.createElement('div');
		title.className = 'product-title';
		title.textContent = product.title;
		const price = document.createElement('div');
		price.className = 'product-price';
		price.textContent = formatPrice(product.price, product.currency);
		const meta = document.createElement('div');
		meta.className = 'row-meta';
		meta.textContent = `${product.sku ? `SKU: ${product.sku} · ` : ''}${Array.isArray(product.images) ? product.images.length : 0} image(s) · `;
		const badge = document.createElement('span');
		badge.className = `badge${product.status === 'published' ? ' published' : ''}`;
		badge.textContent = product.status === 'published' ? 'Published' : 'Draft';
		meta.append(badge);
		details.append(title, price, meta);

		const actions = document.createElement('div');
		actions.className = 'row-actions';
		actions.append(
			makeActionButton('Edit', 'edit', product.id),
			makeActionButton(product.status === 'published' ? 'Unpublish' : 'Publish', 'toggle', product.id),
			makeActionButton('Delete', 'delete', product.id)
		);
		row.append(details, actions);
		ownerProductList.append(row);
	}
}

function makeActionButton(label, action, id) {
	const button = document.createElement('button');
	button.type = 'button';
	button.className = 'secondary';
	button.dataset.action = action;
	button.dataset.id = id;
	button.textContent = label;
	return button;
}

async function loadProducts() {
	if (!supabaseClient) return;
	const query = supabaseClient.from('products')
		.select('id,title,description,price,currency,sku,images,status,created_at,updated_at')
		.order('created_at', { ascending: false });
	const { data, error } = ownerUser
		? await query
		: await query.eq('status', 'published');
	if (error) {
		showMessage(appMessage, `Could not load products: ${error.message}`, 'error');
		return;
	}
	products = data || [];
	privateImageError = false;
	let privateImageMessage = '';
	const paths = [...new Set(products.flatMap(product =>
		(Array.isArray(product.images) ? product.images : []).map(image => image.path).filter(Boolean)
	))];
	if (paths.length) {
		const { data: signedImages, error: signedImageError } = await supabaseClient.storage
			.from(IMAGE_BUCKET).createSignedUrls(paths, 3600);
		if (signedImageError) {
			privateImageError = true;
			privateImageMessage = `Products loaded, but private image links could not be created: ${signedImageError.message}`;
		} else {
			const signedByPath = new Map((signedImages || []).filter(image => image.signedUrl).map(image => [image.path, image.signedUrl]));
			const missingSignedPath = paths.find(path => !signedByPath.has(path));
			if (missingSignedPath) {
				privateImageError = true;
				privateImageMessage = 'Some private product images could not be accessed. Reload the catalog before editing.';
			}
			products = products.map(product => ({
				...product,
				images: (Array.isArray(product.images) ? product.images : []).map(image => ({
					...image,
					signedUrl: image.path ? signedByPath.get(image.path) || '' : ''
				}))
			}));
		}
	}
	renderCatalog();
	if (ownerUser) renderOwnerProducts();
	showMessage(appMessage, privateImageMessage || (ownerUser
		? 'Owner account connected. Product changes are saved to the shared catalog.'
		: 'Showing products published by the store owner.'), privateImageMessage ? 'error' : 'success');
}

function setOwnerUi(isOwner) {
	ownerPanel.hidden = !isOwner;
	loginPanel.hidden = Boolean(signedInUser) || loginPanel.hidden;
	document.querySelector('#accountBtn').hidden = Boolean(signedInUser);
	document.querySelector('#signOutBtn').hidden = !signedInUser;
	const accountStatus = document.querySelector('#accountStatus');
	accountStatus.hidden = !signedInUser;
	accountStatus.textContent = signedInUser
		? `${isOwner ? 'Admin' : 'Customer'} · ${signedInUser.user_metadata?.username || signedInUser.email}`
		: '';
	if (!isOwner) {
		ownerUser = undefined;
		products = products.filter(product => product.status === 'published');
		renderCatalog();
		ownerProductList.replaceChildren();
	}
}

async function checkOwnerSession(session) {
	const token = session?.access_token || null;
	if (token === verifiedToken) return;
	verifiedToken = token;
	if (!session?.user) {
		signedInUser = undefined;
		ownerPanel.hidden = true;
		setOwnerUi(false);
		await loadProducts();
		return;
	}

	signedInUser = session.user;
	const { data, error } = await supabaseClient.rpc('is_store_owner');
	if (error) {
		setOwnerUi(false);
		showMessage(appMessage, `Could not verify owner access. Check the Supabase setup: ${error.message}`, 'error');
		return;
	}
	if (data !== true) {
		setOwnerUi(false);
		await loadProducts();
		showMessage(appMessage, 'Customer account connected. Product-management access is reserved for the administrator.', 'success');
		return;
	}

	ownerUser = session.user;
	setOwnerUi(true);
	loginPanel.hidden = true;
	showMessage(loginMessage, '');
	await loadProducts();
}

function updatePricePrecision() {
	const digits = new Intl.NumberFormat(undefined, {
		style: 'currency',
		currency: currencyInput.value
	}).resolvedOptions().maximumFractionDigits;
	priceInput.step = digits === 0 ? '1' : `0.${'0'.repeat(digits - 1)}1`;
}

function resetProductForm() {
	productForm.reset();
	productForm.elements.productId.value = '';
	productForm.elements.currency.value = 'EUR';
	imageFilesInput.value = '';
	currentEdit = null;
	updatePricePrecision();
	document.querySelector('#saveDraftBtn').textContent = 'Save draft';
	document.querySelector('#cancelEditBtn').hidden = true;
	showMessage(ownerMessage, '');
}

function validatePublish(title, description, price, images) {
	if (!title) return 'Add a product title before publishing.';
	if (!description) return 'Add a description before publishing.';
	if (price === null || !Number.isFinite(price) || price <= 0) return 'Enter a price greater than zero before publishing.';
	if (!images.length) return 'Add at least one product image before publishing.';
	return '';
}

function collectImageUrls() {
	const lines = productForm.elements.imageUrls.value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
	const urls = lines.map(safeImageUrl);
	if (urls.some(url => !url)) throw new Error('Use valid HTTPS image URLs only.');
	return urls;
}

async function uploadProductImages(files, productId) {
	const uploaded = [];
	for (const file of files) {
		if (!IMAGE_TYPES.has(file.type)) throw new Error('Choose JPG, PNG, WebP, GIF, or AVIF image files.');
		if (file.size > MAX_IMAGE_BYTES) throw new Error('Each image must be 10 MB or smaller.');
		const extension = file.type.split('/')[1].replace('jpeg', 'jpg');
		const path = `${ownerUser.id}/${productId}/${crypto.randomUUID()}.${extension}`;
		const { error } = await supabaseClient.storage.from(IMAGE_BUCKET).upload(path, file, {
			cacheControl: '3600',
			contentType: file.type,
			upsert: false
		});
		if (error) {
			if (uploaded.length) {
				const { error: cleanupError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove(uploaded.map(image => image.path));
				if (cleanupError) throw new Error(`${error.message}; uploaded files could not be cleaned up: ${cleanupError.message}`);
			}
			throw new Error(`Image upload failed: ${error.message}`);
		}
		uploaded.push({ url: null, path });
	}
	return uploaded;
}

async function saveProduct(status) {
	showMessage(ownerMessage, '');
	if (privateImageError) {
		showMessage(ownerMessage, 'Private image access is currently unavailable. Reload the catalog before editing to avoid losing image references.', 'error');
		return;
	}
	const title = productForm.elements.title.value.trim();
	const description = productForm.elements.description.value.trim();
	const priceText = priceInput.value.trim();
	const price = priceText ? Number(priceText) : null;
	const currency = currencyInput.value;
	const sku = productForm.elements.sku.value.trim() || null;
	let externalUrls;
	try {
		externalUrls = collectImageUrls();
	} catch (error) {
		showMessage(ownerMessage, error.message, 'error');
		return;
	}
	const files = [...imageFilesInput.files];
	if (files.some(file => !IMAGE_TYPES.has(file.type))) {
		showMessage(ownerMessage, 'Choose JPG, PNG, WebP, GIF, or AVIF image files.', 'error');
		return;
	}
	if (files.some(file => file.size > MAX_IMAGE_BYTES)) {
		showMessage(ownerMessage, 'Each image must be 10 MB or smaller.', 'error');
		return;
	}
	if (externalUrls.length + files.length > MAX_IMAGES) {
		showMessage(ownerMessage, `A product can have up to ${MAX_IMAGES} images.`, 'error');
		return;
	}
	if (price !== null && (!Number.isFinite(price) || price < 0)) {
		showMessage(ownerMessage, 'Enter a valid non-negative price, or leave it blank for a draft.', 'error');
		return;
	}
	if (price !== null && priceInput.validity.stepMismatch) {
		const digits = new Intl.NumberFormat(undefined, { style: 'currency', currency }).resolvedOptions().maximumFractionDigits;
		showMessage(ownerMessage, `This currency allows up to ${digits} decimal place${digits === 1 ? '' : 's'} for prices.`, 'error');
		return;
	}
	if (status === 'published') {
		const error = validatePublish(title, description, price, [...externalUrls, ...files]);
		if (error) {
			showMessage(ownerMessage, error, 'error');
			return;
		}
	}

	const productId = productForm.elements.productId.value || crypto.randomUUID();
	const existingImages = Array.isArray(currentEdit?.images) ? currentEdit.images : [];
	const mappedUrls = externalUrls.map(url => {
		const existing = existingImages.find(image => image.url === url || image.signedUrl === url);
		return existing?.path ? { path: existing.path, url: null } : { url, path: null };
	});
	let uploaded = [];
	try {
		uploaded = await uploadProductImages(files, productId);
		const images = [...mappedUrls, ...uploaded];
		const oldPaths = existingImages.map(image => image.path).filter(Boolean);
		const nextPaths = new Set(images.map(image => image.path).filter(Boolean));
		const removedPaths = oldPaths.filter(path => !nextPaths.has(path));
		const now = new Date().toISOString();
		const row = {
			id: productId,
			title,
			description,
			price,
			currency,
			sku,
			images,
			status,
			updated_at: now
		};
		const { error } = await supabaseClient.from('products').upsert(row);
		if (error) {
			if (uploaded.length) {
				const { error: cleanupError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove(uploaded.map(image => image.path));
				if (cleanupError) throw new Error(`Product save failed: ${error.message}; new images could not be cleaned up: ${cleanupError.message}`);
			}
			throw new Error(`Product save failed: ${error.message}`);
		}
		if (removedPaths.length) {
			const { error: cleanupError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove(removedPaths);
			if (cleanupError) showMessage(ownerMessage, `Product saved, but removed image files could not be cleaned up: ${cleanupError.message}`, 'error');
		}
		resetProductForm();
		await loadProducts();
		if (!ownerMessage.textContent) showMessage(ownerMessage, status === 'published' ? 'Product published to the public catalog.' : 'Draft saved.', 'success');
	} catch (error) {
		showMessage(ownerMessage, error.message, 'error');
	}
}

function startEdit(product) {
	currentEdit = product;
	productForm.elements.productId.value = product.id;
	productForm.elements.title.value = product.title;
	productForm.elements.description.value = product.description || '';
	priceInput.value = product.price ?? '';
	currencyInput.value = product.currency || 'EUR';
	productForm.elements.sku.value = product.sku || '';
	productForm.elements.imageUrls.value = (Array.isArray(product.images) ? product.images : [])
		.map(image => image.path ? image.signedUrl : image.url)
		.filter(Boolean).join('\n');
	imageFilesInput.value = '';
	updatePricePrecision();
	document.querySelector('#saveDraftBtn').textContent = 'Update draft';
	document.querySelector('#cancelEditBtn').hidden = false;
	document.querySelector('#ownerPanel').scrollIntoView({ behavior: 'smooth' });
	productForm.elements.title.focus({ preventScroll: true });
}

async function handleOwnerAction(event) {
	const button = event.target.closest('button[data-action]');
	if (!button) return;
	const product = products.find(item => item.id === button.dataset.id);
	if (!product) {
		showMessage(ownerMessage, 'That product could not be found. Reload and try again.', 'error');
		return;
	}
	try {
		if (button.dataset.action === 'edit') {
			startEdit(product);
			return;
		}
		if (button.dataset.action === 'delete') {
			if (!confirm(`Delete "${product.title}" from the catalog?`)) return;
			const { data, error } = await supabaseClient.from('products').delete().eq('id', product.id).select('id').maybeSingle();
			if (error) throw new Error(`Product delete failed: ${error.message}`);
			if (!data) throw new Error('The product was not deleted. Confirm owner access and database policies.');
			const paths = (Array.isArray(product.images) ? product.images : []).map(image => image.path).filter(Boolean);
			if (paths.length) {
				const { error: cleanupError } = await supabaseClient.storage.from(IMAGE_BUCKET).remove(paths);
				if (cleanupError) showMessage(ownerMessage, `Product deleted, but image cleanup failed: ${cleanupError.message}`, 'error');
			}
			await loadProducts();
			if (!ownerMessage.textContent) showMessage(ownerMessage, 'Product deleted.', 'success');
			return;
		}

		const status = product.status === 'published' ? 'draft' : 'published';
		if (status === 'published') {
			const urls = (Array.isArray(product.images) ? product.images : []).filter(image => imageUrl(image));
			const error = validatePublish(product.title, product.description || '', product.price, urls);
			if (error) {
				showMessage(ownerMessage, `${product.title}: ${error}`, 'error');
				return;
			}
		}
		const { error } = await supabaseClient.from('products')
			.update({ status, updated_at: new Date().toISOString() })
			.eq('id', product.id);
		if (error) throw new Error(`Product status update failed: ${error.message}`);
		await loadProducts();
		showMessage(ownerMessage, status === 'published' ? 'Product published.' : 'Product moved to drafts.', 'success');
	} catch (error) {
		showMessage(ownerMessage, error.message, 'error');
	}
}

async function signIn(event) {
	event.preventDefault();
	showMessage(loginMessage, '');
	const email = loginForm.elements.email.value.trim();
	const password = loginForm.elements.password.value;
	const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
	if (error) {
		showMessage(loginMessage, `Sign-in failed: ${error.message}`, 'error');
		return;
	}
	await checkOwnerSession(data.session);
}

async function signUp(event) {
	event.preventDefault();
	showMessage(loginMessage, '');
	const username = signupForm.elements.username.value.trim();
	const email = signupForm.elements.email.value.trim();
	const password = signupForm.elements.password.value;
	if (username.length < 3 || username.length > 64 || /[\u0000-\u001f\u007f]/u.test(username)) {
		showMessage(loginMessage, 'Use a username with 3–64 characters and no control characters.', 'error');
		return;
	}
	if (password.length < 12) {
		showMessage(loginMessage, 'Use a password with at least 12 characters.', 'error');
		return;
	}
	const { data, error } = await supabaseClient.auth.signUp({
		email,
		password,
		options: {
			data: { username },
			emailRedirectTo: window.location.href.split('#')[0]
		}
	});
	if (error) {
		showMessage(loginMessage, `Account creation failed: ${error.message}`, 'error');
		return;
	}
	signupForm.reset();
	if (!data.user) {
		showMessage(loginMessage, 'Account creation did not return a user. Please try again or contact the store administrator.', 'error');
		return;
	}
	if (data.session) {
		await checkOwnerSession(data.session);
		showMessage(loginMessage, 'Your customer account is ready.', 'success');
	} else {
		showMessage(loginMessage, 'Check your email to confirm your account, then sign in.', 'success');
	}
}

async function initialize() {
	if (!isConfigured()) {
		showMessage(appMessage, 'Setup needed: add your Supabase project URL and publishable key to supabase-config.js, then configure the database using supabase-schema.sql.', 'error');
		productList.append(createEmpty('The online catalog is not configured yet'));
		document.querySelector('#accountBtn').disabled = true;
		return;
	}
	if (!window.supabase?.createClient) {
		showMessage(appMessage, 'Could not load the Supabase client. Check the internet connection or CDN availability.', 'error');
		return;
	}

	supabaseClient = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
		auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true }
	});
	supabaseClient.auth.onAuthStateChange((event, session) => {
		if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
			setTimeout(() => checkOwnerSession(session).catch(error => {
				showMessage(appMessage, `Could not verify the current account: ${error.message}`, 'error');
			}), 0);
		}
	});
	const { data, error } = await supabaseClient.auth.getSession();
	if (error) {
		showMessage(appMessage, `Could not restore the sign-in session: ${error.message}`, 'error');
		return;
	}
	await checkOwnerSession(data.session);
}

document.querySelector('#accountBtn').addEventListener('click', () => {
	loginPanel.hidden = !loginPanel.hidden;
	if (!loginPanel.hidden) {
		signupForm.hidden = true;
		loginForm.hidden = false;
		loginForm.elements.email.focus();
	}
});
document.querySelector('#signOutBtn').addEventListener('click', async () => {
	const { error } = await supabaseClient.auth.signOut();
	if (error) showMessage(appMessage, `Sign-out failed: ${error.message}`, 'error');
});
loginForm.addEventListener('submit', event => {
	signIn(event).catch(error => showMessage(loginMessage, error.message, 'error'));
});
signupForm.addEventListener('submit', event => {
	signUp(event).catch(error => showMessage(loginMessage, error.message, 'error'));
});
document.querySelector('#showSignupBtn').addEventListener('click', () => {
	loginForm.hidden = true;
	signupForm.hidden = false;
	showMessage(loginMessage, '');
	signupForm.elements.username.focus();
});
document.querySelector('#showLoginBtn').addEventListener('click', () => {
	signupForm.hidden = true;
	loginForm.hidden = false;
	showMessage(loginMessage, '');
	loginForm.elements.email.focus();
});
productForm.addEventListener('submit', event => {
	event.preventDefault();
	saveProduct('draft').catch(error => showMessage(ownerMessage, error.message, 'error'));
});
document.querySelector('#publishBtn').addEventListener('click', () => {
	saveProduct('published').catch(error => showMessage(ownerMessage, error.message, 'error'));
});
document.querySelector('#cancelEditBtn').addEventListener('click', resetProductForm);
currencyInput.addEventListener('change', updatePricePrecision);
document.querySelector('#search').addEventListener('input', renderCatalog);
ownerProductList.addEventListener('click', event => {
	handleOwnerAction(event).catch(error => showMessage(ownerMessage, error.message, 'error'));
});
updatePricePrecision();
initialize().catch(error => showMessage(appMessage, `Could not initialize the storefront: ${error.message}`, 'error'));
