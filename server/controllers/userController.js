// controllers/userController.js
import { prisma } from "../config/prisma.js";
import { getBlockedEitherWayIds, getRelationships } from "../services/friendService.js";
import { BOT_USERNAMES } from "../utils/bots.js";
import { isUuid, requireString, optionalString, validateUsername, validateProfileImage } from "../utils/validate.js";

export const getUserProfile = async (req, res) => {
  const { userId } = req.params;
  const targetId = userId || req.user?.id;
  console.log(`🔍 [USER] Fetching profile details for ID: ${targetId}`);

  if (!isUuid(targetId)) {
    return res.status(404).json({
      success: false,
      message: "User not found",
    });
  }

  try {
    const user = await prisma.user.findUnique({
      where: { id: targetId },
      select: {
        id: true,
        name: true,
        username: true,
        bio: true,
        profileImage: true,
        createdAt: true,
        _count: { select: { messages: true } },
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found",
      });
    }

    // Real friend count (previously this was the number of conversations).
    const friends = await prisma.friendship.count({ where: { OR: [{ userAId: user.id }, { userBId: user.id }] } });

    return res.status(200).json({
      success: true,
      user: {
        id: user.id,
        name: user.name,
        username: user.username,
        bio: user.bio,
        avatar: user.profileImage || "",
        memberSince: user.createdAt,
        stats: { friends, messages: user._count.messages },
      },
    });
  } catch (error) {
    console.error("❌ [GET USER PROFILE ERROR]", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching user profile",
    });
  }
};

export const updateUserProfile = async (req, res, next) => {
  const userId = req.user.id;

  try {
    const body = req.body || {};
    const data = {};

    if (body.name !== undefined) data.name = requireString(body.name, "Name", { max: 80 });
    if (body.bio !== undefined) data.bio = optionalString(body.bio, "Bio", { max: 280 }) ?? "";
    if (body.profileImage !== undefined) data.profileImage = validateProfileImage(body.profileImage);
    if (body.username !== undefined) {
      const username = validateUsername(body.username);
      if (username !== req.user.username) {
        const taken = await prisma.user.findFirst({
          where: { username: { equals: username, mode: "insensitive" }, id: { not: userId } },
          select: { id: true },
        });
        if (taken) {
          return res.status(409).json({ success: false, message: "Username is already taken" });
        }
        data.username = username;
      }
    }

    let updatedUser;
    try {
      updatedUser = await prisma.user.update({
        where: { id: userId },
        data,
        select: { id: true, name: true, username: true, bio: true, profileImage: true },
      });
    } catch (err) {
      if (err.code === "P2002") {
        return res.status(409).json({ success: false, message: "Username is already taken" });
      }
      throw err;
    }

    return res.status(200).json({
      success: true,
      message: "Profile updated successfully",
      user: {
        id: updatedUser.id,
        name: updatedUser.name,
        username: updatedUser.username,
        bio: updatedUser.bio,
        profileImage: updatedUser.profileImage || "",
        avatar: updatedUser.profileImage || "",
      },
    });
  } catch (error) {
    return next(error);
  }
};

export const searchUsers = async (req, res, next) => {
  try {
    const searchPattern = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 50) : "";
    const blockedIds = await getBlockedEitherWayIds(req.user.id);

    const users = await prisma.user.findMany({
      where: {
        AND: [
          { id: { notIn: [req.user.id, ...blockedIds] } },
          // People who turned off "searchable" do not appear (bots have no settings row and stay visible).
          { OR: [{ settings: { is: null } }, { settings: { is: { searchable: true } } }] },
          { OR: [
            { name: { contains: searchPattern, mode: "insensitive" } },
            { username: { contains: searchPattern, mode: "insensitive" } },
          ] },
        ],
      },
      select: { id: true, name: true, username: true, profileImage: true },
      take: 10,
    });

    const relationships = await getRelationships(req.user.id, users.map((u) => u.id));
    return res.status(200).json({
      success: true,
      users: users.map((u) => ({
        ...u,
        isBot: BOT_USERNAMES.includes(u.username),
        ...relationships.get(u.id),
      })),
    });
  } catch (error) {
    return next(error);
  }
};

export const getUserActivities = async (req, res) => {
  const userId = req.user.id;
  console.log(`🔍 [USER] Fetching activities for user: ${userId}`);

  try {
    const activities = [];

    // 1. Get user signup activity
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { createdAt: true },
    });
    if (user) {
      activities.push({
        id: "act-signup",
        type: "signup",
        title: "Joined Blink Chat App",
        description: `Welcome to Blink! Your account was created successfully.`,
        timestamp: user.createdAt,
      });
    }

    // 2. Get last 3 conversations started/joined
    const conversations = await prisma.conversation.findMany({
      where: {
        participants: {
          some: { userId: userId },
        },
      },
      include: {
        participants: {
          include: {
            user: {
              select: { id: true, name: true, username: true },
            },
          },
        },
      },
      orderBy: { updatedAt: "desc" },
      take: 3,
    });

    conversations.forEach((conv) => {
      const otherParticipant = conv.participants.find((p) => p.userId !== userId);
      if (otherParticipant) {
        activities.push({
          id: `act-conv-${conv.id}`,
          type: "conversation",
          title: `Started chat with ${otherParticipant.user.name}`,
          description: `Established a new conversation channel under @${otherParticipant.user.username}.`,
          timestamp: conv.createdAt,
        });
      }
    });

    // 3. Get last 3 messages sent
    const lastMessages = await prisma.message.findMany({
      where: { senderId: userId },
      include: {
        conversation: {
          include: {
            participants: {
              include: {
                user: {
                  select: { name: true },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: 3,
    });

    lastMessages.forEach((msg) => {
      const otherParticipant = msg.conversation.participants.find((p) => p.userId !== userId);
      const recipientName = otherParticipant ? otherParticipant.user.name : "chat";
      activities.push({
        id: `act-msg-${msg.id}`,
        type: "message",
        title: `Sent message to ${recipientName}`,
        description: `"${msg.text.length > 40 ? msg.text.substring(0, 40) + '...' : msg.text}"`,
        timestamp: msg.createdAt,
      });
    });

    // Sort activities by timestamp desc
    activities.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    return res.status(200).json({
      success: true,
      activities: activities.slice(0, 5), // return top 5
    });
  } catch (error) {
    console.error("❌ [GET USER ACTIVITIES ERROR]", error);
    return res.status(500).json({
      success: false,
      message: "Error fetching user activities",
    });
  }
};
