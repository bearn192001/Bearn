import { init } from '/js/core.js';
import { param, message, money } from '/js/flow-common.js';

const $ = (id) => document.getElementById(id);
const paymentLinkFeeRate = amount => amount < 10000 ? 0.30 : amount <= 30000 ? 0.20 : 0.15;
const paymentLinkFee = amount => Math.round(amount * paymentLinkFeeRate(amount));
let payableAmount = 0;
let activePaymentId = '';
let statusTimer = null;
let statusBusy = false;
let redirecting = false;
let activeClient = null;

function showAutoPanel(panel) {
  ['prePayment', 'processingPanel', 'qrisPanel', 'paidPanel'].forEach(id => { $(id).hidden = id !== panel; });
}
function showAutoError(error) {
  $('autoPaymentError').textContent = error?.message || 'Pembayaran tidak dapat diproses. Silakan coba kembali.';
  $('autoPaymentError').hidden = false;
  if (statusTimer) clearInterval(statusTimer);
  $('startAutoPayment').disabled = false;
  $('startAutoPayment').textContent = 'Coba Buat QRIS Lagi';
  showAutoPanel('prePayment');
}
function stopStatusPolling() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
}

async function createAutoPayment(client, slug) {
  const { data, error } = await client.functions.invoke('create-payment', { body: { slug } });
  if (error) {
    let detail = error.message || 'Supabase gagal membuat pembayaran.';
    try { const payload = await error.context?.json?.(); if (payload?.message) detail = payload.message; } catch {}
    throw new Error(detail);
  }
  if (!data?.ok) throw new Error(data?.message || 'Gagal membuat QRIS.');
  if (!data.paymentId || (!data.qrUrl && !data.checkoutUrl)) throw new Error('Cashi tidak mengirim QRIS atau tautan checkout.');
  return data;
}

async function checkAutoPayment(manual = false) {
  if (!activePaymentId || statusBusy || redirecting) return;
  statusBusy = true;
  const button = $('checkPayment');
  if (manual) { button.disabled = true; button.textContent = 'Memeriksa pembayaran…'; }
  try {
    const { data: result, error } = await activeClient.functions.invoke('check-payment', {
      body: { paymentId: activePaymentId }
    });
    if (error) {
      let detail = error.message || 'Belum dapat memeriksa status pembayaran.';
      try { const payload = await error.context?.json?.(); if (payload?.message) detail = payload.message; } catch {}
      throw new Error(detail);
    }
    if (!result?.ok) throw new Error(result?.message || 'Belum dapat memeriksa status pembayaran.');
    if (result.status === 'paid') {
      // Check Status may report the final settled amount including a Cashi
      // surcharge that was not present in the Create Order response.
      const settledAmount = Number(result.paidAmount);
      if (Number.isSafeInteger(settledAmount) && settledAmount >= payableAmount) {
        payableAmount = settledAmount;
        $('qrisAmount').textContent = money(payableAmount);
        $('qrisAdminFee').textContent = money(payableAmount - Number($('qrisBaseAmount').dataset.amount || payableAmount));
      }
      redirecting = true; stopStatusPolling(); showAutoPanel('paidPanel');
      $('paymentMessage').textContent = 'Pembayaran terverifikasi. Mengalihkan…';
      const paidDescription = $('paidPanel').querySelector('p');
      if (paidDescription) paidDescription.textContent = `Pembayaran ${money(payableAmount)} sudah terverifikasi. Kamu akan segera dialihkan ke halaman akses Auto Link.`;
      setTimeout(() => { location.replace(`/with-auto-link.html?paid=${encodeURIComponent(activePaymentId)}&slug=${encodeURIComponent(param('slug') || '')}&amount=${encodeURIComponent(payableAmount)}`); }, 1400);
    } else if (result.status === 'expired' || result.status === 'failed') {
      stopStatusPolling(); throw new Error('QRIS sudah kedaluwarsa atau transaksi gagal. Silakan buat QRIS baru.');
    } else {
      $('autoCheckText').textContent = manual ? 'Pembayaran belum terdeteksi. Kami akan memeriksa kembali otomatis.' : 'Belum terdeteksi. Pengecekan otomatis tetap berjalan…';
      if (manual) $('paymentMessage').textContent = 'Pembayaran belum terdeteksi. Pastikan nominal sudah dibayar dan tunggu beberapa saat.';
    }
  } catch (error) {
    $('paymentMessage').textContent = error.message || 'Pengecekan gagal. Sistem akan mencoba kembali.';
  } finally {
    statusBusy = false;
    if (manual && button) { button.disabled = false; button.textContent = '↻  Cek Pembayaran'; }
  }
}

async function initAutoCheckout(slug, client) {
  activeClient = client;
  $('autoCheckout').hidden = false;
  $('legacyCheckout').hidden = true;
  const { data: autoLink, error: autoLinkError } = await client.from('auto_links')
    .select('title,slug,price,access_mode,is_published').eq('slug', slug).maybeSingle();
  const configuredAutoPrice = Number(autoLink?.price);
  if (autoLinkError || !autoLink || !autoLink.is_published || !['paid_direct', 'choice'].includes(autoLink.access_mode) ||
      !Number.isSafeInteger(configuredAutoPrice) || configuredAutoPrice < 2000 || configuredAutoPrice > 10000000) {
    throw new Error('Auto Link tidak tersedia atau nominal aksesnya belum valid.');
  }
  payableAmount = configuredAutoPrice;
  const prePrice = document.querySelector('.price-line strong');
  if (prePrice) prePrice.textContent = money(configuredAutoPrice);
  const footnote = document.querySelector('.payment-footnote');
  if (footnote) footnote.textContent = `Harga akses ${money(configuredAutoPrice)}. Periksa total akhir yang ditampilkan oleh Cashi sebelum menyelesaikan pembayaran.`;
  $('startAutoPayment').addEventListener('click', async () => {
    if ($('startAutoPayment').disabled) return;
    $('startAutoPayment').disabled = true;
    showAutoPanel('processingPanel');
    let remaining = 3;
    $('processingCount').textContent = remaining;
    const countdown = setInterval(() => {
      remaining -= 1;
      $('processingCount').textContent = Math.max(remaining, 0);
      if (remaining <= 0) clearInterval(countdown);
    }, 1000);
    try {
      const [payment] = await Promise.all([
        createAutoPayment(client, slug),
        new Promise(resolve => setTimeout(resolve, 3000))
      ]);
      activePaymentId = payment.paymentId;
      // Display the amount Cashi actually returned. The gateway fee field is
      // retained for diagnostics only because Cashi docs do not define its unit.
      const requested = Number(payment.requestedAmount) || configuredAutoPrice;
      payableAmount = Number(payment.amount);
      const additionalCashiFee = Number(payment.adminFee);
      if (!Number.isSafeInteger(payableAmount) || payableAmount < requested ||
          !Number.isSafeInteger(additionalCashiFee) || payableAmount - requested !== additionalCashiFee) {
        throw new Error('Total pembayaran dari Cashi tidak valid. Silakan buat QRIS baru.');
      }
      $('qrisAmount').textContent = money(payableAmount);
      $('qrisBaseAmount').textContent = money(requested);
      $('qrisBaseAmount').dataset.amount = String(requested);
      $('qrisAdminFee').textContent = additionalCashiFee > 0 ? money(additionalCashiFee) : 'Sesuai checkout Cashi';
      $('paymentOrderId').textContent = payment.orderId || payment.paymentId;
      const checkoutLink = $('paymentCheckoutLink');
      checkoutLink.hidden = !payment.checkoutUrl;
      if (payment.checkoutUrl) checkoutLink.href = payment.checkoutUrl;
      if (payment.qrUrl) {
        $('paymentQr').src = payment.qrUrl;
        $('paymentQr').hidden = false;
        $('qrFallback').hidden = true;
        $('paymentQr').onerror = () => {
          $('paymentQr').hidden = true;
          $('qrFallback').hidden = false;
          $('qrFallback').textContent = 'QRIS tidak dapat ditampilkan. Gunakan tombol Buka Halaman Pembayaran di bawah.';
        };
      } else {
        $('paymentQr').hidden = true;
        $('qrFallback').hidden = false;
        $('qrFallback').textContent = 'Cashi menyediakan pembayaran melalui halaman checkout.';
      }
      showAutoPanel('qrisPanel');
      $('autoCheckText').textContent = 'Memeriksa pembayaran secara berkala…';
      statusTimer = setInterval(() => checkAutoPayment(false), 5000);
      checkAutoPayment(false);
    } catch (error) {
      clearInterval(countdown);
      showAutoError(error);
    }
  });
  $('checkPayment').addEventListener('click', () => checkAutoPayment(true));
}


let plInfo=null, plPaymentId='', plTimer=null, plBusy=false, plRedirect=false, plPayable=0;
const showPlPanel=id=>['plPrePayment','plProcessing','plQris','plPaid'].forEach(x=>$(x).hidden=x!==id);
async function loadPaymentLink(slug){
 const client=window.BEARN?.client;
 if(!client)throw new Error('Koneksi BEARN belum tersedia.');
 const {data:statusData}=await client.rpc('bearn_public_link_status',{p_type:'payment',p_slug:slug});
 if(statusData?.status==='blocked')throw new Error(statusData.message||'Link ini diblokir oleh admin BEARN.');
 if(statusData?.status==='deleted')throw new Error('Link ini sudah dihapus oleh pemiliknya.');
 if(statusData?.status==='not_found')throw new Error('Payment Link tidak ditemukan.');
 const {data,error}=await client.from('payment_links').select('title,slug,price,is_active').eq('slug',slug).maybeSingle();
 if(error||!data||!data.is_active)throw new Error('Payment Link tidak ditemukan atau sudah tidak aktif.');
 const price=Number(data.price);if(!Number.isSafeInteger(price)||price<2000||price>10000000)throw new Error('Nominal Payment Link harus Rp2.000 sampai Rp10.000.000.');
 plInfo=data;
 $('plTitle').textContent=data.title;
 $('plAmount').textContent=money(price);
 $('plConfirmProduct').textContent=data.title;
 $('plConfirmPrice').textContent=money(price);
 // Public aggregate exposes only the number of verified sales, never buyer/order details.
 const {data:salesCount,error:salesError}=await client.rpc('get_public_payment_link_sales',{p_slug:slug});
 $('plSold').textContent=!salesError&&Number.isFinite(Number(salesCount))?Number(salesCount).toLocaleString('id-ID'):'0';
 $('paymentLinkCheckout').hidden=false;$('autoCheckout').hidden=true;$('legacyCheckout').hidden=true;
}
function openPaymentLinkConfirmation(){
 if(!plInfo)return;
 $('plConfirmAccepted').checked=false;
 $('plConfirmPay').disabled=true;
 $('plConfirmError').hidden=true;
 $('plConfirmModal').hidden=false;
 document.body.classList.add('pl-modal-open');
 $('plCancelConfirm').focus();
}
function closePaymentLinkConfirmation(){
 $('plConfirmModal').hidden=true;
 document.body.classList.remove('pl-modal-open');
 $('plStart').focus();
}
async function startPaymentLinkPayment(){
 closePaymentLinkConfirmation();
 $('plStart').disabled=true;showPlPanel('plProcessing');$('plError').hidden=true;
 $('plMessage').textContent='';
 try{
  const client=window.BEARN?.client;
  if(!client)throw new Error('Koneksi Supabase belum tersedia.');
  const {data,error}=await client.functions.invoke('create-payment-link',{body:{slug:plInfo.slug}});
  if(error){
   let detail=error.message||'Supabase gagal membuat pembayaran.';
   try{const payload=await error.context?.json?.();if(payload?.message)detail=payload.message;}catch{}
   throw new Error(detail);
  }
  if(!data?.ok)throw new Error(data?.message||'Gagal membuat QRIS Payment Link.');
  plPaymentId=data.paymentId;plPayable=Number(data.amount)||Number(data.requestedAmount);
  $('plPayable').textContent=money(plPayable);
  $('plBaseAmount').textContent=money(Number(data.requestedAmount)||Number(plInfo.price));
  $('plAdminFee').textContent=money(0);
  $('plOrderId').textContent=data.orderId||data.paymentId;
  $('plCheckoutUrl').hidden=!data.checkoutUrl;if(data.checkoutUrl)$('plCheckoutUrl').href=data.checkoutUrl;
  $('plQr').hidden=!data.qrUrl;$('plQrFallback').hidden=!!data.qrUrl;
  if(data.qrUrl){$('plQr').src=data.qrUrl;$('plQr').onerror=()=>{$('plQr').hidden=true;$('plQrFallback').hidden=false;$('plQrFallback').textContent='QRIS tidak dapat ditampilkan. Gunakan checkout Cashi.';};}
  showPlPanel('plQris');plTimer=setInterval(()=>checkPaymentLinkStatus(false),5000);checkPaymentLinkStatus(false);
 }catch(e){$('plError').textContent=e.message||'Pembayaran tidak dapat dibuat.';$('plError').hidden=false;showPlPanel('plPrePayment');$('plStart').disabled=false;}
}
async function checkPaymentLinkStatus(manual){
 if(!plPaymentId||plBusy||plRedirect)return;plBusy=true;
 if(manual){$('plCheck').disabled=true;$('plCheck').textContent='Memeriksa…';}
 try{
  const client=window.BEARN?.client;
  if(!client)throw new Error('Koneksi Supabase belum tersedia.');
  const {data,error}=await client.functions.invoke('check-payment-link',{body:{paymentId:plPaymentId}});
  if(error){
   let detail=error.message||'Gagal memeriksa pembayaran.';
   try{const payload=await error.context?.json?.();if(payload?.message)detail=payload.message;}catch{}
   throw new Error(detail);
  }
  if(!data?.ok)throw new Error(data?.message||'Gagal memeriksa pembayaran.');
  if(data.status==='paid'){
   plRedirect=true;clearInterval(plTimer);showPlPanel('plPaid');
   setTimeout(()=>location.replace(`/with-payment-link.html?paid=${encodeURIComponent(plPaymentId)}`),3000);
  }else if(['failed','expired'].includes(data.status)){
   clearInterval(plTimer);throw new Error('Pembayaran gagal atau kedaluwarsa. Muat ulang halaman untuk mencoba lagi.');
  }else{$('plCheckText').textContent='Pembayaran belum terdeteksi. Pemeriksaan otomatis tetap berjalan.';if(manual)$('plMessage').textContent='Belum terdeteksi. Pastikan QRIS sudah dibayar.';}
 }catch(e){$('plMessage').textContent=e.message||'Pengecekan gagal.';}
 finally{plBusy=false;if(manual){$('plCheck').disabled=false;$('plCheck').textContent='↻ Cek Pembayaran';}}
}

async function initLegacyPayment(type, slug, client) {
  $('autoCheckout').hidden = true;
  $('legacyCheckout').hidden = false;
  if (!client || !slug || !['auto', 'payment'].includes(type)) {
    message('legacyPaymentMessage', 'Detail pembayaran tidak valid.'); return;
  }
  const {data:linkStatus}=await client.rpc('bearn_public_link_status',{p_type:type,p_slug:slug});
  if(linkStatus?.status==='blocked'){message('legacyPaymentMessage',linkStatus.message||'Link ini diblokir oleh admin BEARN.');return;}
  if(linkStatus?.status==='deleted'){message('legacyPaymentMessage','Link ini sudah dihapus oleh pemiliknya.');return;}
  const table = type === 'auto' ? 'auto_links' : 'payment_links';
  const columns = type === 'auto' ? 'title,slug,price,access_mode,is_published' : 'title,slug,price,description,is_active';
  const { data, error } = await client.from(table).select(columns).eq('slug', slug).maybeSingle();
  if (error || !data || (type === 'auto' && !data.is_published) || (type === 'payment' && !data.is_active)) {
    message('legacyPaymentMessage', 'Link pembayaran tidak ditemukan atau sudah tidak aktif.'); return;
  }
  const amount = Number(data.price);
  const feeRate = type === 'payment' ? paymentLinkFeeRate(amount) : 0;
  const fee = type === 'auto' ? Math.round(amount * 0.20) : paymentLinkFee(amount);
  const net = amount - fee;
  $('checkoutType').textContent = type === 'auto' ? 'AUTO LINK DIRECT' : 'PAYMENT LINK';
  $('checkoutTitle').textContent = data.title;
  $('checkoutDescription').textContent = data.description || '';
  $('checkoutAmount').textContent = money(amount);
  $('checkoutFeeLabel').textContent = type === 'auto' ? 'Biaya BEARN' : `Biaya platform (${Math.round(feeRate * 100)}%)`;
  $('checkoutFee').textContent = money(fee);
  $('checkoutCreatorNet').textContent = money(net);
  $('checkoutTotal').textContent = money(amount);
  $('paymentUnavailable').textContent = 'Pembayaran otomatis untuk jenis link ini belum diaktifkan.';
  message('legacyPaymentMessage', 'Status lunas hanya boleh dicatat setelah diverifikasi oleh server pembayaran.');
}

document.addEventListener('DOMContentLoaded', async () => {
  await init();
  const type = param('type');
  const slug = param('slug');
  const client = window.BEARN?.client;
  if (type === 'auto' && slug && client) { try { await initAutoCheckout(slug, client); } catch (error) { $('autoCheckout').hidden = false; $('autoPaymentError').textContent = error.message || 'Auto Link gagal dimuat.'; $('autoPaymentError').hidden = false; } }
  else if (type === 'payment' && slug && client) {
    try {
      await loadPaymentLink(slug);
      $('plStart').addEventListener('click', openPaymentLinkConfirmation);
      $('plCancelConfirm').addEventListener('click', closePaymentLinkConfirmation);
      $('plConfirmAccepted').addEventListener('change', (event) => {
        $('plConfirmPay').disabled = !event.target.checked;
        $('plConfirmError').hidden = true;
      });
      $('plConfirmPay').addEventListener('click', () => {
        if (!$('plConfirmAccepted').checked) {
          $('plConfirmError').hidden = false;
          return;
        }
        startPaymentLinkPayment();
      });
      $('plConfirmModal').addEventListener('click', (event) => {
        if (event.target === $('plConfirmModal')) closePaymentLinkConfirmation();
      });
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !$('plConfirmModal').hidden) closePaymentLinkConfirmation();
      });
      $('plCheck').addEventListener('click',()=>checkPaymentLinkStatus(true));
    }
    catch (error) { $('paymentLinkCheckout').hidden=false; $('autoCheckout').hidden=true; $('legacyCheckout').hidden=true; $('plError').textContent=error.message||'Payment Link gagal dimuat.'; $('plError').hidden=false; }
  } else await initLegacyPayment(type, slug, client);
});
