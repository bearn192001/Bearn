const MAX_BADGE = 999;

function badgeText(count) {
  return count > MAX_BADGE ? '999+' : String(count);
}

function setBadge(node, count, mode = 'count') {
  if (!node) return;
  node.hidden = count < 1;
  node.textContent = mode === 'dot' ? '' : badgeText(count);
  node.setAttribute('aria-label', count ? `${count} notifikasi belum dibaca` : 'Tidak ada notifikasi baru');
}

export async function getUnreadNotificationCount(client, userId) {
  if (!client || !userId) return 0;
  // The SQL RPC counts every unread row, without the 1,000-row PostgREST cap.
  const { data, error } = await client.rpc('bearn_unread_notification_count');
  if (error) {
    console.warn('[BEARN notifications] unread count RPC:', error.message);
    return 0;
  }
  return Math.max(0, Number(data || 0));
}

export async function initNotificationBadge(client, user) {
  if (!client || !user?.id) return;
  const menuToggle = document.getElementById('menuToggle');
  const notificationLink = document.querySelector('.nav-notifications-link');
  if (!menuToggle || !notificationLink) return;
  let topBadge = menuToggle.querySelector('.nav-notification-badge');
  if (!topBadge) {
    topBadge = document.createElement('span');
    topBadge.className = 'nav-notification-badge nav-notification-badge-top';
    topBadge.setAttribute('aria-hidden', 'true');
    menuToggle.append(topBadge);
  }
  let menuBadge = notificationLink.querySelector('.nav-notification-badge');
  if (!menuBadge) {
    menuBadge = document.createElement('span');
    menuBadge.className = 'nav-notification-badge nav-notification-badge-menu';
    menuBadge.setAttribute('aria-hidden', 'true');
    notificationLink.append(menuBadge);
  }

  let refreshing = false;
  const refresh = async () => {
    if (refreshing) return;
    refreshing = true;
    try {
      const count = await getUnreadNotificationCount(client, user.id);
      setBadge(topBadge, count, 'dot');
      setBadge(menuBadge, count);
    } finally { refreshing = false; }
  };
  await refresh();
  // Refresh when returning to the tab and periodically while the dashboard is open.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  window.setInterval(refresh, 60000);
  window.addEventListener('bearn:notifications-updated', refresh);
  // Recount immediately after opening the notification center in another tab.
  window.addEventListener('storage', event => {
    if (event.key === 'bearn:notifications-updated') refresh();
  });
}
