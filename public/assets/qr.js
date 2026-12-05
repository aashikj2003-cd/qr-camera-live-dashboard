async function loadQr() {
  const img = document.getElementById("qr");
  const status = document.getElementById("qr-status");
  const directLink = document.getElementById("direct-deals-link");

  try {
    const res = await fetch(`/api/qr?origin=${encodeURIComponent(location.origin)}`);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "QR request failed");

    img.src = data.qrDataUrl;
    img.alt = "Scan to open Mega Festive Deals & Cashback Store";
    status.textContent = "Point your phone camera at the QR code above to unlock offers.";

    if (directLink && data.cameraUrl) {
      directLink.href = data.cameraUrl;
      directLink.classList.remove("disabled-link");
    }
  } catch (e) {
    status.textContent = e.message;
    status.classList.add("error");
  }
}

loadQr();
