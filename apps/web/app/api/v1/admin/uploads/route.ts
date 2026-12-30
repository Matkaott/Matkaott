import { bunnyLibrary } from "@matka/bunny";
import { staffAction } from "../staff";
import { authorizeUpload } from "./service";

export function POST(request: Request) {
  const library = bunnyLibrary();
  return library ? authorizeUpload(request, library) : staffAction(request, "media.upload", "admin.upload.request", true);
}
