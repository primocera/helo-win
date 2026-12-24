// The terms page. A draft for the seller to review. It answers 404 until every value of `legal` in lib/product.ts is
// set, so an incomplete page cannot go live. Set the "Last updated" date when it does.
// - PCs per key and freeing one: app/src/main/license.ts        - what agents may do: app/src/main/bridge.ts
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { legal, product } from "@/lib/product";
import styles from "../privacy/privacy.module.css";

export const metadata: Metadata = {
  title: `Terms: ${product.name}`,
  description: `The terms for buying and using ${product.name}.`,
};

export default function TermsPage() {
  const { sellerName, supportEmail, refundRule, governingLaw } = legal;
  if (!sellerName || !supportEmail || !refundRule || !governingLaw) notFound();
  const n = product.name;
  return (
    <main className={styles.page}>
      <Link className={styles.back} href="/">
        ← {n}
      </Link>
      <h1 className={styles.title}>Terms</h1>
      <p className={styles.updated}>Last updated 24 December 2026.</p>

      <p>
        {n} is made by {sellerName}. These terms apply when you buy or use it.
      </p>

      <h2>Your license</h2>
      <ul>
        <li>You pay {product.price} once. It is not a subscription.</li>
        <li>
          One license key works on up to {product.maxPcs} PCs at a time. To move it to another PC, deactivate it in
          Settings on the old one first.
        </li>
        <li>The license lets you use {n}. It does not let you resell it or share your key with others.</li>
      </ul>

      <h2>Payment</h2>
      <p>
        {n} is sold through Polar, a reseller. Polar sells it to you, takes the payment and sends the receipt and your
        license key. Polar&apos;s own terms apply to the payment.
      </p>

      <h2>Refunds</h2>
      <p>{refundRule}</p>

      <h2>Your coding agents</h2>
      <p>
        {n} shows what your coding agents ask and passes on your answer. You decide what to allow. What an agent does on
        your PC, including anything you allow from {n}, remains your responsibility.
      </p>

      <h2>No warranty</h2>
      <p>
        {n} is provided as is. We do not promise that it is free of errors or that it will always work with other
        companies&apos; apps and services. As far as the law allows, we are not liable for losses that come from using
        it. Nothing in these terms takes away rights the law gives you as a consumer.
      </p>

      <h2>Governing law</h2>
      <p>{governingLaw}</p>

      <h2>Privacy</h2>
      <p>
        The <Link href="/privacy">privacy page</Link> says what {n} keeps on your PC and what it sends.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about {n} or these terms: <a href={`mailto:${supportEmail}`}>{supportEmail}</a>.
      </p>
    </main>
  );
}
