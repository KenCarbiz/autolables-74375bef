// Server composition of native MarketPASS delivery over the existing modules. Not
// registered in any function entry point: no environment lookup, credential, URL or
// network call lives here, and it stays closed unless every port and key is supplied.
import { createArtworkExchangeHandler, createArtworkExchangePorts, parseArtworkExchangeKeys } from "./artwork-exchange-runtime.mjs";
import { preflightImage } from "./image-decoder.mjs";
import { createNativeDeliveryAuthority } from "./native-delivery-authority.mjs";
import { NATIVE_DESKTOP } from "./native-delivery-contract.mjs";
import { createNativeDeliveryProducer } from "./native-delivery-exchange.mjs";
import { createScopedBillingAuthority, createSignedMediaRequestVerifier } from "./runtime-authority-adapters.mjs";
import { createMarketpassHttpHandler } from "./runtime-http-handler.mjs";
import { createMediaProofIssuer, createServerAuthorityPorts, mediaProofVerifierConfig, parseMediaProofKeys } from "./server-authority-ports.mjs";

export const NATIVE_EXCHANGE_PATH = "/artwork-exchange/native/v1";

// The existing private gateway, unchanged, behind ports that admit only the native
// desktop rendition and, on each of the gateway's two reads, re-certify its digests
// together with the registry's current composition digest and delivery approval.
export function createNativeDeliveryGateway(config, ports, authority) {
  const { profile, width, height, mime } = NATIVE_DESKTOP;
  return createMarketpassHttpHandler(config, {
    ...ports,
    async verifyRequest(request, id, o) {
      const r = await ports.verifyRequest(request, id, o);
      return r?.profile === profile ? r : null;
    },
    async queryPrimary(sql, params, o) {
      const rows = await ports.queryPrimary(sql, params, o);
      const r = Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
      if (!r || r.width !== width || r.height !== height || r.mime_type !== mime || !["factory", "actual-enhanced"].includes(params[8])) return [];
      return await authority.certified({ tenantId: params[0], storeId: params[1], versionId: params[7], objectSha: r.object_sha, sourceSha: params[10], backgroundSha: params[11] }) ? rows : [];
    },
    // The row's recorded size is a claim; the encoded image header has to agree with it.
    async readPrivate(tenant, key, options, o) {
      const found = await ports.readPrivate(tenant, key, options, o), head = preflightImage(found?.bytes);
      return head.ok && head.width === width && head.height === height ? found : null;
    },
  });
}

export function createNativeDeliveryService(config, { rpc, execute, readPrivate, sha256, now }) {
  const enabled = config?.enabled === true, { environment } = config ?? {};
  const keyring = parseMediaProofKeys(config?.mediaProofKeys);
  const authority = createNativeDeliveryAuthority(config, { rpc, now });
  const server = createServerAuthorityPorts({ execute });
  const produce = createNativeDeliveryProducer(enabled ? parseArtworkExchangeKeys(config.exchangeKeys) : null, {
    now, authority, claimNonce: createArtworkExchangePorts({ rpc, now }).claimNonce,
    issueProof: createMediaProofIssuer({ keyring, environment }, { readCurrentGrant: server.readCurrentGrant, now }),
  });
  return Object.freeze({
    exchange: createArtworkExchangeHandler({ enabled, produce, path: NATIVE_EXCHANGE_PATH }),
    media: createNativeDeliveryGateway({ enabled }, {
      verifyRequest: createSignedMediaRequestVerifier(mediaProofVerifierConfig(keyring, environment), { readCurrentGrant: server.readCurrentGrant, now }),
      readBillingAuthority: createScopedBillingAuthority({ enabled }, { readVerifiedMapping: server.readVerifiedMapping, readAuthorityRows: server.readAuthorityRows, now }),
      readCurrentEvidence: server.readCurrentEvidence, queryPrimary: server.queryPrimary, readPrivate, sha256, now,
    }, authority),
  });
}
