Page({
  data: { shops: [], location: null },

  onLoad() {
    this.loadShops();
  },

  loadShops() {
    this.setData({ shops: [] });
  },
});
