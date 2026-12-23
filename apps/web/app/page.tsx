import ViewerApp from "./ViewerClient";

export const dynamic = "force-dynamic";

export default function Viewer() {
  const isDevelopment = process.env.MATKA_ENV === "development";

  return (
    <>
      <h1 className="viewerSsrTitle">Matka</h1>
      <ViewerApp isDevelopment={isDevelopment} />
    </>
  );
}
