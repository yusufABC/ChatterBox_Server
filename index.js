require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require('firebase-admin');

const app = express();
const PORT = process.env.PORT || 3000;
const Stripe = require("stripe");
const stripe = Stripe(process.env.PAYMENT_GATEWAY_KEY);
app.use(cors());
app.use(express.json());


const decodedKey = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decodedKey);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
});


// MongoDB URI
const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.sgdhrky.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

// MongoDB Client
const client = new MongoClient(uri, {
  serverApi: {
    version: ServerApiVersion.v1,
    strict: true,
    deprecationErrors: true,
  }
});

// Connect to MongoDB
async function run() {
  try {
    // await client.connect();
    // await client.db("admin").command({ ping: 1 });
    // console.log("✅ Pinged your deployment. Connected to MongoDB!");
    const postsCollection = client.db("forumDB").collection("posts");
    const userCollection = client.db("forumDB").collection("user");
    const announcementCollection = client.db("forumDB").collection("announcements");
    const commentsCollection = client.db('forumDB').collection('comments')
    const commentReportsCollection = client.db('forumDB').collection('commentReport')
    const tagsCollection = client.db('forumDB').collection('tags');

//______ custom middleWares //____

const verifyFBToken=async (req,res,next)=>{
  console.log('header in middleware',req.headers)
  const authHeader=req.headers.authorization
  if(!authHeader){
    return res.status(401).send({message:'unauthorized access'})
  }
  const token=authHeader.split(' ')[1];
  if(!token){
    return res.status(401).send({message:'unauthorized access'})
    
  }


  // verify the token 
try{
  const decoded=await admin.auth().verifyIdToken(token)
  req.decoded=decoded
    next()
}
catch(error){
    return res.status(403).send({message:'Forbidden access'})
  
}


}

// Payment Integration --------.>








app.post("/create-payment-intent", async (req, res) => {
  try {
    const { membership, amount, email } = req.body;

    const paymentIntent = await stripe.paymentIntents.create({
      amount, // amount in cents
      currency: "usd",
      metadata: { membership, email },
    });

    res.send({
      clientSecret: paymentIntent.client_secret,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "PaymentIntent creation failed" });
  }
});



app.post("/posts", verifyFBToken, async (req, res) => {
  try {
    const post = req.body;
    const authorEmail = post.authorEmail; // Make sure you send this from frontend

    // 1. Find the user and their membership
    const user = await userCollection.findOne({ email: authorEmail });
    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    const membership = user.membership || "normal";

    // 2. Count user’s posts
    const postCount = await postsCollection.countDocuments({ authorEmail });

    // 3. Define membership limits
    const limits = {
      normal: 5,
      gold: 10,
      platinum: Infinity, // unlimited
    };

    // 4. Check if user is over limit
    if (postCount >= limits[membership]) {
      return res.status(403).json({
        message: `You have reached your post limit (${limits[membership]} for ${membership} members). Upgrade your membership to post more.`,
      });
    }

    // 5. If allowed → insert post
    post.createdAt = new Date();
    const result = await postsCollection.insertOne(post);

    res.status(201).send(result);
  } catch (err) {
    console.error("Error creating post:", err);
    res.status(500).json({ error: "Failed to create post" });
  }
});


    // user 
    app.post("/users", async (req, res) => {
      try {
        const user = req.body
        const email = user.email;
        user.role = "user"
         user.membership = "normal"
        user.created_at = new Date().toString()
        user.last_log_in = new Date().toString()

        const existingUser = await userCollection.findOne({ email });
        console.log(existingUser)


        if (existingUser) {
          const result = await userCollection.updateOne(
            { email },

            {
              $set: {
                last_log_in: new Date().toString()
              }
            }

          )
          return res.send(result)
        }



        const result = await userCollection.insertOne(user)
        res.send(result)
      } catch (err) {
        res.status(500).json({ error: "Failed to save user" });
      }
    });



app.get("/users/:email", async (req, res) => {
  const { email } = req.params;
  const user = await userCollection.findOne({ email });

  if (user) {
    let limit = user.membership === "normal" ? 5
              : user.membership === "gold" ? 10
              : Infinity;

    const postCount = await client.db("forumDB")
      .collection("posts")
      .countDocuments({ authorEmail: email });

    res.send({
      ...user,
      limit,
      used: postCount
    });
  } else {
    res.status(404).send({ message: "User not found" });
  }
});


    //<----- Api for Update Membership ----->
app.patch("/users/membership/:email", async (req, res) => {
  try {
    const email = req.params.email.toLowerCase(); // normalize email
    const { membership } = req.body;

    if (!membership) {
      return res.status(400).json({ error: "Membership type is required" });
    }

    const filter = { email: { $regex: new RegExp(`^${email}$`, "i") } }; 
    const updateDoc = { $set: { membership } };

    const result = await userCollection.updateOne(filter, updateDoc, { upsert: true });

    if (result.matchedCount === 0 && result.upsertedCount === 0) {
      return res.status(404).json({ error: "User not found" });
    }

    res.json({ success: true, message: `Membership updated to ${membership}`, result });
  } catch (err) {
    console.error("Error updating membership:", err);
    res.status(500).json({ error: "Failed to update membership" });
  }
});



//<----- Api to check Post limit for a member ----->
app.get("/posts/limit-info/:email", async (req, res) => {
  try {
    const email = req.params.email;

    // Get user membership
    const user = await userCollection.findOne({ email });
    const membership = user?.membership || "normal";

    // Count posts
    const postCount = await postsCollection.countDocuments({ authorEmail: email });

    res.send({ postCount, membership });
  } catch (err) {
    res.status(500).json({ error: "Failed to fetch post info" });
  }
});



    // Get All Users 
    app.get("/users", async (req, res) => {
      try {
        const users = await userCollection.find().toArray();
        res.json(users);
      } catch (err) {
        res.status(500).json({ error: "Failed to fetch users" });
      }
    });


    // get user's role 
    app.get("/users/role/:email", async (req, res) => {
      const email = req.params.email
      const result = await userCollection.findOne({ email })
      if (!result) return res.status(404).send({ message: "User not found" })
      res.send({ role: result?.role })
    })


    // 📌 Get all posts
    // app.get('/posts', async (req, res) => {
    //   try {
    //     const posts = await postsCollection.find().toArray();
    //     res.json(posts);
    //   } catch (err) {
    //     res.status(500).json({ error: 'Failed to fetch posts' });
    //   }
    // });




    // upvote and downvote a post 

 app.get('/posts/with-meta', async (req, res) => {
  try {
    const { tag } = req.query;
    const matchStage = tag ? { tags: { $in: [tag.toLowerCase()] } } : {};

    const result = await postsCollection.aggregate([
      { $match: matchStage },
      {
        $lookup: {
          from: 'comments',
          localField: '_id',
          foreignField: 'postId',
          as: 'comments',
        },
      },
      {
        $addFields: {
          commentCount: { $size: '$comments' },
          voteDifference: { $subtract: ['$upVote', '$downVote'] },
        },
      },
      { $project: { comments: 0 } },
      { $sort: { creation_date: -1 } },
    ]).toArray();

    res.send(result);
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Failed to fetch posts with meta' });
  }
});


    // Sort by popularity (upVote - downVote)
    app.get('/posts/popular', async (req, res) => {
      try {
        const posts = await postsCollection.aggregate([
          {
            $addFields: {
              voteDifference: { $subtract: ['$upVote', '$downVote'] },
            },
          },
          { $sort: { voteDifference: -1, creation_date: -1 } },
        ]).toArray();

        res.send(posts);
      } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Failed to sort posts' });
      }
    });

    // Upvote or downvote
    app.patch('/posts/:id/vote', async (req, res) => {
  try {
    const { id } = req.params;
    const { type, userEmail } = req.body;  // Must send userEmail from frontend

    if (!['up', 'down'].includes(type)) {
      return res.status(400).json({ message: 'Invalid vote type' });
    }

    const post = await postsCollection.findOne({ _id: new ObjectId(id) });
    if (!post) return res.status(404).json({ message: 'Post not found' });

    const upVoters = post.upVoters || [];
    const downVoters = post.downVoters || [];
    let update = {};

    if (type === 'up') {
      if (upVoters.includes(userEmail)) {
        // Remove upvote (toggle off)
        update = { $pull: { upVoters: userEmail }, $inc: { upVote: -1 } };
      } else {
        // Add upvote, remove downvote if exists
        update = { 
          $addToSet: { upVoters: userEmail }, 
          $pull: { downVoters: userEmail },
          $inc: { upVote: 1, downVote: downVoters.includes(userEmail) ? -1 : 0 }
        };
      }
    } else if (type === 'down') {
      if (downVoters.includes(userEmail)) {
        // Remove downvote (toggle off)
        update = { $pull: { downVoters: userEmail }, $inc: { downVote: -1 } };
      } else {
        // Add downvote, remove upvote if exists
        update = { 
          $addToSet: { downVoters: userEmail }, 
          $pull: { upVoters: userEmail },
          $inc: { downVote: 1, upVote: upVoters.includes(userEmail) ? -1 : 0 }
        };
      }
    }

    await postsCollection.updateOne({ _id: new ObjectId(id) }, update);
    const updatedPost = await postsCollection.findOne({ _id: new ObjectId(id) });

    res.json({
      upVote: updatedPost.upVote || 0,
      downVote: updatedPost.downVote || 0
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: 'Vote failed' });
  }
});




    // --------- COMMENT ROUTES ----------

    // Add a comment
    app.post('/comments', async (req, res) => {
      try {
        const { postId, userEmail, userName, text } = req.body;
        if (!postId || !text) return res.status(400).json({ message: "Invalid data" });

        const result = await commentsCollection.insertOne({
          postId: new ObjectId(postId),
          userEmail,
          userName,
          text,
          createdAt: new Date(),
        });
        res.send(result);
      } catch (e) {
        res.status(500).json({ message: 'Failed to add comment' });
      }
    });

    // Get all comments of a post
    app.get('/comments/:postId', async (req, res) => {
      try {
        const { postId } = req.params;
        const comments = await commentsCollection
          .find({ postId: new ObjectId(postId) })
          .sort({ createdAt: -1 })
          .toArray();
        res.json(comments);
      } catch (e) {
        res.status(500).json({ message: 'Failed to get comments' });
      }
    });



    // report a comment 

    // Report a comment
    app.post('/comments/:commentId/report', async (req, res) => {
      try {
        const { commentId } = req.params;
        const { feedback, reporterEmail } = req.body;

        if (!feedback) {
          return res.status(400).json({ message: 'Feedback is required' });
        }

        const report = {
          commentId: new ObjectId(commentId),
          feedback,
          reporterEmail: reporterEmail || 'Anonymous',
          reportedAt: new Date(),
        };

        const result = await commentReportsCollection.insertOne(report);
        res.json({ success: true, reportId: result.insertedId });
      } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Failed to report comment' });
      }
    });




    //------ Admin Report Handling Apis-------//

    // GET /admin/reports
    app.get('/admin/reports',verifyFBToken, async (req, res) => {
      try {
        const reports = await commentReportsCollection.aggregate([
          {
            $lookup: {
              from: 'comments',
              localField: 'commentId',
              foreignField: '_id',
              as: 'commentDetails'
            }
          },
          {
            $unwind: '$commentDetails'
          },
          {
            $project: {
              _id: 1,
              feedback: 1,
              reportedAt: 1,
              commentId: 1,
              reporterEmail: 1,
              commentUserEmail: '$commentDetails.userEmail',
              commentText: '$commentDetails.text'
            }
          }
        ]).toArray();

        res.json(reports);
      } catch (err) {
        console.error(err);
        res.status(500).json({ error: 'Failed to fetch reports' });
      }
    });


    // PATCH /admin/reports/:reportId/resolve
    app.patch('/admin/reports/:reportId/resolve', async (req, res) => {
      try {
        const { reportId } = req.params;
        await commentReportsCollection.deleteOne({ _id: new ObjectId(reportId) });
        res.json({ message: 'Report resolved and removed' });
      } catch (err) {
        res.status(500).json({ error: 'Failed to resolve report' });
      }
    });

    // DELETE /admin/comments/:commentId
    app.delete('/admin/comments/:commentId', async (req, res) => {
      try {
        const { commentId } = req.params;
        await commentsCollection.deleteOne({ _id: new ObjectId(commentId) });
        res.json({ message: 'Comment deleted' });
      } catch (err) {
        res.status(500).json({ error: 'Failed to delete comment' });
      }
    });




    // ---------- Admin Profile Stats ----------
    app.get('/admin/stats',verifyFBToken, async (req, res) => {

      try {
        const [totalUsers, totalPosts, totalComments] = await Promise.all([
          userCollection.estimatedDocumentCount(),
          postsCollection.estimatedDocumentCount(),
          commentsCollection.estimatedDocumentCount(),
        ]);

        res.send({ totalUsers, totalPosts, totalComments });
      } catch (e) {
        console.error(e);
        res.status(500).json({ message: 'Failed to get stats' });
      }
    });

    // ---------- Tags ----------
    app.get('/tags',verifyFBToken, async (req, res) => {
      try {
        const tags = await tagsCollection.find().sort({ createdAt: -1 }).toArray();
        res.send(tags);
      } catch (e) {
        res.status(500).json({ message: 'Failed to fetch tags' });
      }
    });

    app.post('/tags', async (req, res) => {
      try {
        const { name } = req.body;
        if (!name?.trim()) return res.status(400).json({ message: 'Tag name is required' });

        // prevent duplicates
        const exists = await tagsCollection.findOne({ name: name.trim().toLowerCase() });
        if (exists) {
          return res.status(409).json({ message: 'This tag already exists' });
        }

        const result = await tagsCollection.insertOne({
          name: name.trim().toLowerCase(),
          createdAt: new Date(),
        });
        res.send(result);
      } catch (e) {
        res.status(500).json({ message: 'Failed to create tag' });
      }
    });











    // announcement api routes 

    app.post('/announcements',verifyFBToken, async (req, res) => {
      try {
        const announcement = req.body;
        const result = await announcementCollection.insertOne(announcement);
        res.send(result);
      } catch (err) {
        res.status(500).json({ error: "Failed to post announcement" });
      }
    });

    // get all post by specific user 

    app.get('/posts-user', async (req, res) => {
      try {
        const { email } = req.query;
        const query = email ? { authorEmail: email } : {};
        const posts = await postsCollection.find(query).toArray();
        res.json(posts);
      } catch (err) {
        res.status(500).json({ error: 'Failed to fetch posts' });
      }
    });

    // Delete a post by ID
    app.delete('/posts/:id', async (req, res) => {
      try {
        const { id } = req.params;
        const result = await postsCollection.deleteOne({ _id: new ObjectId(id) });
        res.send(result);
      } catch (e) {
        res.status(500).json({ message: 'Failed to delete post' });
      }
    });


    app.get('/announcements', async (req, res) => {
      try {
        const all = await announcementCollection.find().toArray();
        res.send(all);
      } catch (err) {
        res.status(500).json({ error: "Failed to fetch announcements" });
      }
    });


    // ✅ ADD THIS ENDPOINT to support search + sorting for Relevant Posts
app.get('/posts/search', async (req, res) => {
  try {
    const { tag = '', sort = 'recent' } = req.query;

    const query = tag
      ? {
          $or: [
            { 'tag.label': { $regex: tag, $options: 'i' } },
            { tag: { $regex: tag, $options: 'i' } }
          ]
        }
      : {};

    const sortOption = sort === 'popularity'
      ? { voteDifference: -1, creation_date: -1 }
      : { creation_date: -1 };

    const pipeline = [
      { $match: query },
      {
        $addFields: {
          voteDifference: { $subtract: ['$upVote', '$downVote'] }
        }
      },
      { $sort: sortOption }
    ];

    const posts = await postsCollection.aggregate(pipeline).toArray();

    // Deduplicate on backend (for safety)
    const uniquePosts = Array.from(new Map(posts.map(p => [p._id.toString(), p])).values());

    res.send(uniquePosts);
  } catch (err) {
    console.error('Search posts error:', err);
    res.status(500).json({ message: 'Failed to search posts' });
  }
});

    // Test Route
    app.get('/', (req, res) => {
      res.send('Forum backend is running...');
    });


  } catch (err) {
    console.error("❌ MongoDB connection failed:", err);
  }




}






// 🔧 Call the async function
run().catch(console.dir);



// Start Server
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
});
