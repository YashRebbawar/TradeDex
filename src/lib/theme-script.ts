export const THEME_KEY = "desk-theme";

/**
 * Runs before the page paints (inlined in <head>), so the saved theme shows at once with no flash.
 * A plain string: it must not depend on React. "system" follows the device.
 */
export const THEME_SCRIPT = `(function(){try{var c=localStorage.getItem("${THEME_KEY}")||"system";var d=c==="system"?(matchMedia("(prefers-color-scheme: light)").matches?"light":"dark"):c;document.documentElement.setAttribute("data-theme",d);}catch(e){document.documentElement.setAttribute("data-theme","dark");}})()`;
