// Chinese dictionary: English source text -> Simplified Chinese.
// One file per area of the site under ./zh so translations stay next to each
// other; a key missing here simply shows in English.
import common from "./zh/common";
import home from "./zh/home";
import courses from "./zh/courses";
import account from "./zh/account";
import classes from "./zh/classes";
import python from "./zh/python";
import pages from "./zh/pages";

export const zh: Readonly<Record<string, string>> = {
  ...common,
  ...home,
  ...courses,
  ...account,
  ...classes,
  ...python,
  ...pages,
};
