// What both the app and its pages have to know about files that are chosen in a page.
export const largestUpload = 100 * 1024 * 1024;
export const mostFiles = 5_000;

// hidden files and what a build made are no part of a course
export const needed = (path: string) => !path.split("/").some(p => (p.startsWith(".") && p !== "." && p !== "..") || p === "__MACOSX" || p === "node_modules" || p === "target");
