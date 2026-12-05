/* Shared BEARN page-header clock (WIB) */
(() => {
  const update = () => {
    const time = new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(new Date());
    document.querySelectorAll('[data-bearn-updated]').forEach(el => {
      el.textContent = `Diperbarui ${time} WIB`;
    });
  };
  update();
  window.setInterval(update, 30000);
})();
