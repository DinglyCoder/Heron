import { installBadgePreview } from "./badge-preview.js";
import "./tag-content.js";
import { xHosts, xPostPath } from "./post-url.js";

installBadgePreview(xHosts, xPostPath.source, "1800000000000000001");
