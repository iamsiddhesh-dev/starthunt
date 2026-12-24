import { redirect } from "next/navigation";

// Old links to /hunt still open the chat.
export default function HuntPage() {
  redirect("/chat");
}
