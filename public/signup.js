const form = document.getElementById("signupForm");
const status = document.getElementById("signupStatus");
const button = document.getElementById("createButton");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  status.textContent = "Creating your account...";

  const handle = document.getElementById("handle").value.trim().toLowerCase();
  const email = document.getElementById("email").value.trim();
  const password = document.getElementById("password").value;

  try {
    const response = await fetch("/api/register", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handle, email, password })
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || "Could not create your account.");
    }

    window.location.href = "chat.html";
  } catch (error) {
    status.textContent = error.message;
    button.disabled = false;
  }
});
