import { ViewTransition } from "react";
import LibraryClient from "./LibraryClient";

export default function LibraryPage() {
  return (
    <ViewTransition
      enter={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      exit={{
        "nav-forward": "nav-forward",
        "nav-back": "nav-back",
        default: "none",
      }}
      default="none"
    >
      <LibraryClient />
    </ViewTransition>
  );
}
