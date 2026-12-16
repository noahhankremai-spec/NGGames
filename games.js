const games = {
  "drive-mad": {
    title: "Drive Mad",
    url: "https://pgn.ftp.sh/scramjet/57muao3g/l2zgxgln/https%3A%2F%2Felliott964.github.io%2Fpenguin-games%2Fdrive-mad"
  },
  "burger-run": {
    title: "60 Second Burger Run",
    url: "/misc/60-sec-burger-run/index.html"
  },
  "retro-bowl": {
    title: "Retro Bowl",
    url: "/misc/retro-bowl-game/index.html"
  }
};

const modal = document.getElementById("gameModal");
const frame = document.getElementById("gameFrame");
const title = document.getElementById("gameTitle");
const openTab = document.getElementById("openGameTab");

document.querySelectorAll("[data-game]").forEach((button) => {
  button.addEventListener("click", () => {
    const game = games[button.dataset.game];
    if (!game) return;

    title.textContent = game.title;
    frame.title = game.title;
    frame.src = game.url;
    openTab.href = game.url;
    modal.classList.add("active");
  });
});

function closeGame() {
  modal.classList.remove("active");
  frame.src = "about:blank";
}

document.getElementById("closeGame").addEventListener("click", closeGame);
modal.addEventListener("click", (event) => {
  if (event.target === modal) closeGame();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeGame();
});
