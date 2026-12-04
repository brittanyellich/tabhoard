for (const form of document.querySelectorAll(".lookup-form")) {
  const input = form.elements.namedItem("actor");
  const feedback = document.getElementById(
    input.getAttribute("aria-describedby"),
  );

  function showRequiredMessage() {
    input.setAttribute("aria-invalid", "true");
    input.focus();
    feedback.textContent = "Enter an Atmosphere handle or DID.";
  }

  input.addEventListener("invalid", (event) => {
    event.preventDefault();
    showRequiredMessage();
  });

  form.addEventListener("submit", (event) => {
    if (!input.value.trim().replace(/^@/, "")) {
      event.preventDefault();
      showRequiredMessage();
    }
  });

  input.addEventListener("input", () => {
    input.removeAttribute("aria-invalid");
    feedback.textContent = "";
  });
}
