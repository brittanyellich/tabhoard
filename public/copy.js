document.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-copy]");
  if (!button) return;
  const input = document.getElementById(button.dataset.copy);
  input.select();
  if (navigator.clipboard) {
    try {
      await navigator.clipboard.writeText(input.value);
      const text = button.querySelector("span") ?? button;
      const label = text.textContent;
      text.textContent = "Copied";
      setTimeout(() => {
        text.textContent = label;
      }, 1200);
    } catch {
      input.focus();
      input.select();
    }
  }
});
