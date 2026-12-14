import { isXId } from "./post-url.js";

function publishedPost(platform, value) {
  if (
    !value ||
    value.platform !== platform ||
    !isXId(value.postId) ||
    typeof value.text !== "string"
  )
    throw new Error("The publishing adapter did not return a valid post.");
  return {
    platform,
    postId: value.postId,
    text: value.text,
    ...(value.replyTo ? { replyTo: value.replyTo } : {}),
  };
}

/** Wraps demo and observed-X publishers in the same composer contract. */
export function createPublishingAdapter({ platform, submit, read }) {
  if (typeof platform !== "string" || !platform)
    throw new TypeError("A publishing platform is required.");
  if (typeof submit !== "function" || typeof read !== "function")
    throw new TypeError("Publishing adapters require submit and read functions.");
  return {
    async publish(draft) {
      return publishedPost(platform, await submit(draft));
    },
    async observe(publication) {
      const expected = publishedPost(platform, publication);
      const current = publishedPost(platform, await read(expected));
      if (current.postId !== expected.postId)
        throw new Error("The publishing adapter observed a different post.");
      return current;
    },
  };
}

export function createDemoPublishingAdapter({ allocatePostId, renderPost }) {
  const posts = new Map();
  return createPublishingAdapter({
    platform: "x",
    async submit(draft) {
      const post = publishedPost("x", {
        platform: "x",
        postId: allocatePostId(),
        text: draft.text,
        replyTo: draft.replyTo,
      });
      posts.set(post.postId, post);
      await renderPost(post);
      return post;
    },
    async read({ postId }) {
      const post = posts.get(postId);
      if (!post) throw new Error("The published demo post is unavailable.");
      return post;
    },
  });
}

export function createXObservationAdapter({ submit, observe }) {
  return createPublishingAdapter({ platform: "x", submit, read: observe });
}
