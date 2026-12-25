import TitleEditor from "../../../TitleEditor";

export default async function Page({ params }: { params: Promise<{ titleId: string }> }) {
  const { titleId } = await params;
  return <TitleEditor id={titleId} />;
}
