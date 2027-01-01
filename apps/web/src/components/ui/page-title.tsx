/** The title of a home and of an area's main page: the one large `h1`. */
export function PageTitle({ children }: { readonly children: string }) {
  return (
    <h1 className="wrap-anywhere text-2xl lg:text-3xl 2xl:text-4xl">
      <bdi>{children}</bdi>
    </h1>
  );
}
