for (const image of document.querySelectorAll("img[data-shelf-image]")) {
  image.addEventListener("error", () => {
    image.hidden = true;
  });
  if (image.complete && image.naturalWidth === 0) image.hidden = true;
}
