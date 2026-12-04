import { init } from '/js/core.js';
import { param, money } from '/js/flow-common.js';
document.addEventListener('DOMContentLoaded',async()=>{
 try{
  await init();
  const id=param('paid');
  if(!id)throw new Error('ID transaksi tidak ditemukan.');
  const client=window.BEARN?.client;
  if(!client)throw new Error('Koneksi Supabase belum tersedia.');
  const {data,error}=await client.functions.invoke('payment-link-payment-access',{body:{paymentId:id}});
  if(error){
   let detail=error.message||'Pembayaran belum terverifikasi.';
   try{const payload=await error.context?.json?.();if(payload?.message)detail=payload.message;}catch{}
   throw new Error(detail);
  }
  if(!data?.ok)throw new Error(data?.message||'Pembayaran belum terverifikasi.');
  document.getElementById('paidTitle').textContent='Pembayaran berhasil!';
  document.getElementById('paidDescription').textContent=`Pembayaran ${money(data.amount)} untuk “${data.title}” telah terverifikasi. Pendapatan bersih sudah dicatat ke saldo pemilik Payment Link.`;
  const destination=document.getElementById('destinationLink');
  if(data.destination_url){
    destination.href=data.destination_url;destination.hidden=false;
    document.getElementById('paidDescription').textContent += ' Kamu akan diarahkan ke tujuan akses dalam beberapa detik.';
    setTimeout(()=>location.replace(data.destination_url),2500);
  }
  document.getElementById('dashboardLink').hidden=false;
 }catch(error){
  document.getElementById('paidTitle').textContent='Verifikasi pembayaran belum berhasil';
  document.getElementById('paidDescription').textContent=error.message||'Silakan kembali ke halaman pembayaran dan cek status transaksi.';
  const link=document.getElementById('dashboardLink');link.hidden=false;link.textContent='Kembali ke halaman BEARN';link.href='/';
 }
});
