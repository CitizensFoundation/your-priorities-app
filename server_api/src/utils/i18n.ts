import i18n from "i18next";
import Backend from "i18next-fs-backend";

i18n.use(Backend).init({
  // this is the defaults
  backend: {
    // path where resources get loaded from
    loadPath: "../locales/{{lng}}/translation.json",

    // path to post missing resources
    addPath: "../locales/{{lng}}/translation.missing.json",

    // jsonIndent to use when storing json files
    jsonIndent: 2,
  },
});

export default i18n;
