function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('copper')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
