import { createFileRoute, Link } from "@tanstack/react-router";
import { Clause, LegalArticle } from "@/components/legal-article";
import { useBrand } from "@/components/brand-context";
import { isReimagoLook } from "@/lib/site-brand";
import { ResellerLegal } from "@/components/reseller-legal";

export const Route = createFileRoute("/operator-terms")({
  component: OperatorTermsPage,
});

function OperatorTermsPage() {
  const brand = useBrand();
  if (!isReimagoLook(brand)) return <ResellerLegal kind="terms" />;
  return (
    <LegalArticle
      kicker="Legal notices"
      title="Operator terms"
      lede="REIMAGO, Inc. Social Network Operator Terms and Conditions. This agreement is between the social network operator (“OPERATOR”) and REIMAGO, Inc. (“REIMAGO”). It governs the purchase of social network products. The current Reimagine offer on the homepage is a separate signup. These operator terms remain the historical agreement for social-network products."
    >
      <p>
        Canonical operator terms:{" "}
        <a className="underline underline-offset-4" href="https://reimago.ai/operator-tos.one">
          https://reimago.ai/operator-tos.one
        </a>
        . End users of a network an operator creates are bound by the{" "}
        <Link to="/terms" className="underline underline-offset-4">
          user terms
        </Link>
        .
      </p>

      <Clause heading="1. This is an agreement between the social network operator and REIMAGO, Inc.">
        <p>
          This is an agreement between the Social Network Operator and REIMAGO, Inc. It governs the purchase of
          any social network product or service offered by REIMAGO. REIMAGO offers the social network hosting and
          marketing services and domain registration to OPERATOR conditioned on acceptance without modification.
          Purchase of the REIMAGO social network products constitutes acceptance. This agreement contains
          disclaimers of warranties and liability (see the warranty sections of the canonical operator terms) and
          an exclusive remedy. These provisions form the essential basis of the agreement.
        </p>
      </Clause>

      <Clause heading="2. How REIMAGO may modify this agreement">
        <p>
          REIMAGO may amend this agreement at any time, without notice, by posting the amended terms on
          reimago.ai, labeled Legal, at the bottom of the home page, and in signup forms that must be accepted in
          order to purchase services. Continued use after the effective date of a change is acceptance.
        </p>
      </Clause>

      <Clause heading="3. Additional terms">
        <p>
          Any REIMAGO site may contain additional terms. If those conflict with this agreement, this agreement
          prevails. Users of any social network the operator creates are bound by the REIMAGO, Inc. user terms and
          agree to them when they sign up.
        </p>
      </Clause>

      <Clause heading="4. Sub-domains">
        <p>
          REIMAGO may offer sub-domains (such as user.operatornetworkname.com). All sub-domains of a top-level
          domain registered by REIMAGO, and any rights in those sub-domains, are retained by REIMAGO. An operator
          may be granted certain non-exclusive rights to use a sub-domain, for example to market web services,
          hosting, social networking, or a weblog. Information entered on a sub-domain will be made public, and
          REIMAGO is not responsible for content posted there.
        </p>
      </Clause>

      <Clause heading="5. Product offering and excess usage">
        <p>
          REIMAGO may change the social networking products offered and may move an operator to a product that is
          not the same as the original product purchased. Products and allocations are listed on reimago.ai.
          Excess usage charges stated in the published operator terms are: throughput $2.00 per additional GB per
          month; disk space $5.00 per additional GB per month; users $0.02 per additional user per month. Those
          figures are the historical operator schedule, not the Reimagine launch price on the homepage.
        </p>
      </Clause>

      <Clause heading="6. Custom development">
        <p>
          REIMAGO may offer custom development with a specific social network product. REIMAGO may be unable to
          develop a requested feature and may refuse a requested feature for any reason. REIMAGO and the operator
          will develop an initial statement of work for custom projects in excess of 10 hours of initial
          development. That statement of work is an addendum to the contract.
        </p>
      </Clause>

      <Clause heading="7. Ad revenue and revenue sharing">
        <p>
          REIMAGO receives all revenue from ads and REIMAGO-generated promotions on the free social network
          product and does not pay the operator for that revenue. On the revenue-share product, REIMAGO initially
          receives the revenue and pays the operator 50% of revenue received when the earned balance exceeds $100,
          within 30 days of receipt. REIMAGO solely determines the position, frequency, and source of ads on
          revenue-share sites, and pays the operator 50% of revenue from REIMAGO-generated promotions on those
          sites.
        </p>
        <p>
          On Total Control and Corporate Custom products, the operator chooses whether to place ads. If the
          operator uses the REIMAGO advertising management system, the operator pays REIMAGO 15% of the ad revenue
          generated. If the operator agrees to place REIMAGO-sold ads, REIMAGO pays the operator 50% of the ad
          revenue generated by those ads after a 15% commission.
        </p>
      </Clause>

      <Clause heading="8. Termination and transition">
        <p>
          An operator may terminate a social network product at any time. If an operator of a free or revenue-share
          product terminates, REIMAGO may elect to continue operating the network. If REIMAGO does, the operator
          agrees to transfer ownership of the domain to REIMAGO and agrees not to use automated content retrieval,
          including harvesting or spidering, to recapture content or users.
        </p>
        <p>
          If an operator of a Total Control or Corporate Custom product terminates, REIMAGO will provide a copy of
          the user data, including publicly posted text, imagery, and videos, within 30 days after receiving notice
          and collecting all fees owed. Notice must be received by fax or certified mail. The operator of those two
          products maintains ownership of the domain used to provide the social network.
        </p>
      </Clause>

      <Clause heading="9. Content on the network">
        <p>
          REIMAGO does not claim ownership of content the operator or the operator’s users submit for inclusion on
          the REIMAGO network. For content the operator submits on publicly accessible areas, the operator grants
          REIMAGO a world-wide, royalty-free, non-exclusive, perpetual, irrevocable, and fully sublicensable
          license to use, distribute, reproduce, modify, adapt, publish, translate, publicly perform, and publicly
          display that content and to incorporate it into other works. “Publicly accessible” has the same meaning
          as in the user terms. The canonical operator terms continue this license and the sections that follow it,
          including the warranty disclaimers. Those sections remain in force as published at the canonical address.
        </p>
      </Clause>
    </LegalArticle>
  );
}
