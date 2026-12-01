import { createHash } from "node:crypto";
import { hashSignal, signRequest } from "@worldcoin/idkit-core";
import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  parseEventLogs,
  zeroAddress,
  zeroHash,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

const eas = "0x4200000000000000000000000000000000000021";
const abi = parseAbi([
  "function attest((bytes32 schema,(address recipient,uint64 expirationTime,bool revocable,bytes32 refUID,bytes data,uint256 value) data) request) payable returns (bytes32)",
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid,bytes32 schema,uint64 time,uint64 expirationTime,uint64 revocationTime,bytes32 refUID,address recipient,address attester,bool revocable,bytes data))",
  "event Attested(address indexed recipient,address indexed attester,bytes32 uid,bytes32 indexed schemaUID)",
]);

export function credentialCommitment(account) {
  return `0x${createHash("sha256").update(account.public_key).digest("hex")}`;
}

export function createRealIdentity(env, fetcher = fetch) {
  const {
    HERON_WORLD_APP_ID: appId,
    HERON_WORLD_RP_ID: rpId,
    HERON_WORLD_SIGNING_KEY: signingKeyHex,
    HERON_WORLD_ACTION: action,
    HERON_EAS_SCHEMA: schema,
    HERON_EAS_SIGNER: privateKey,
    HERON_BASE_RPC_URL: rpc,
  } = env;
  if (
    !appId?.startsWith("app_") ||
    !/^rp_[\w-]+$/.test(rpId ?? "") ||
    !action ||
    !signingKeyHex ||
    !/^0x[\da-f]{64}$/i.test(schema ?? "") ||
    !/^0x[\da-f]{64}$/i.test(privateKey ?? "") ||
    !rpc
  ) {
    throw new Error(
      "Set the World ID and Base Sepolia configuration listed in the README.",
    );
  }
  const issuer = privateKeyToAccount(privateKey);
  const transport = http(rpc, { timeout: 8_000 });
  const chain = createPublicClient({ chain: baseSepolia, transport });
  const wallet = createWalletClient({
    account: issuer,
    chain: baseSepolia,
    transport,
  });
  let issuance = Promise.resolve();

  function begin(account) {
    const { sig, nonce, createdAt, expiresAt } = signRequest({
      signingKeyHex,
      action,
      ttl: 300,
    });
    return {
      app_id: appId,
      action,
      signal: account.id,
      validThrough: createdAt + 7 * 86400,
      rp_context: {
        rp_id: rpId,
        nonce,
        created_at: createdAt,
        expires_at: expiresAt,
        signature: sig,
      },
    };
  }

  async function verify(result, flow, now) {
    const entry = result?.responses?.[0];
    if (
      result?.protocol_version !== "4.0" ||
      result.environment !== "production" ||
      result.action !== action ||
      result.nonce !== flow.rp_context.nonce ||
      result.responses?.length !== 1 ||
      entry?.identifier !== "proof_of_human" ||
      entry.issuer_schema_id !== 1 ||
      typeof entry.signal_hash !== "string" ||
      entry.signal_hash.toLowerCase() !==
        hashSignal(flow.signal).toLowerCase() ||
      !Number.isSafeInteger(entry.expires_at_min) ||
      entry.expires_at_min < flow.validThrough ||
      flow.validThrough * 1000 <= now ||
      typeof entry.nullifier !== "string" ||
      !/^(?:0x[\da-f]{1,64}|[0-9]{1,78})$/i.test(entry.nullifier)
    )
      return null;
    const response = await fetcher(
      `https://developer.world.org/api/v4/verify/${rpId}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(result),
        signal: AbortSignal.timeout(12_000),
        redirect: "error",
      },
    );
    if (!response.ok) return null;
    const validated = await response.json();
    if (validated.success !== true || validated.environment !== "production")
      return null;
    return {
      subject: createHash("sha256")
        .update(`${rpId}:${action}:${BigInt(entry.nullifier)}`)
        .digest("hex"),
      expiresAt: flow.validThrough * 1000,
    };
  }

  function attest(account, expiresAt) {
    const write = issuance.then(async () => {
      const { request } = await chain.simulateContract({
        account: issuer,
        address: eas,
        abi,
        functionName: "attest",
        args: [
          {
            schema,
            data: {
              recipient: zeroAddress,
              expirationTime: BigInt(Math.floor(expiresAt / 1000)),
              revocable: true,
              refUID: zeroHash,
              data: credentialCommitment(account),
              value: 0n,
            },
          },
        ],
      });
      const hash = await wallet.writeContract(request);
      const receipt = await chain.waitForTransactionReceipt({
        hash,
        timeout: 60_000,
      });
      const event = parseEventLogs({
        abi,
        eventName: "Attested",
        logs: receipt.logs,
      }).find(
        (log) =>
          log.address.toLowerCase() === eas &&
          log.args.attester.toLowerCase() === issuer.address.toLowerCase() &&
          log.args.schemaUID.toLowerCase() === schema.toLowerCase(),
      );
      if (receipt.status !== "success" || !event)
        throw new Error("Base Sepolia did not confirm the credential.");
      return event.args.uid;
    });
    issuance = write.catch(() => {});
    return write;
  }

  async function active(uid, commitment, now) {
    const record = await chain.readContract({
      address: eas,
      abi,
      functionName: "getAttestation",
      args: [uid],
    });
    return (
      record.uid === uid &&
      record.schema.toLowerCase() === schema.toLowerCase() &&
      record.attester.toLowerCase() === issuer.address.toLowerCase() &&
      record.revocable &&
      record.revocationTime === 0n &&
      record.expirationTime * 1000n > BigInt(now) &&
      record.data === commitment
    );
  }

  return { begin, verify, attest, active };
}
