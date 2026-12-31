// 都道府県のページの「白地図を印刷する」。地図だけの 1 枚にして、端末の印刷の画面を開く
const page = document.documentElement, button = document.querySelector(".print");
button.hidden = false;
button.addEventListener("click", () => { page.classList.add("blank"); print(); });
// スマホは印刷の画面が閉じる前に afterprint が届くことがあるので、ページにもう一度触ったときに戻す
for (const type of ["pointerdown", "keydown"]) addEventListener(type, () => page.classList.remove("blank"));
