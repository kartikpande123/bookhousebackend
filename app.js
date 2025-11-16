const express = require("express");
const app = express();
const port = 2002;
const multer = require("multer");
const admin = require("./db/firebase").firebaseAdmin;
const cors = require("cors");
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcrypt');


app.use(cors());
app.use(express.json());





// Firestore and Realtime Database setup
const firestore = admin.firestore();
const realtimeDB = admin.database();
const bucket = admin.storage().bucket();


// Configure multer for handling file uploads
const storage = multer.memoryStorage();
const upload = multer({
  storage: storage,
  limits: {
    fileSize: 10 * 1024 * 1024, // 10MB limit
  },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image files are allowed!'), false);
    }
  }
});

// Root route
app.get("/", (req, res) => {
  res.send("Backend Started!");
});


//Categories
// POST API to store categories in Firebase Realtime Database
// POST API to add categories with hierarchical structure
app.post("/api/categories", async (req, res) => {
  try {
    const { category, subCategory, subCategory2 } = req.body;

    // Validation: Check if required fields are provided
    if (!category || !subCategory) {
      return res.status(400).json({
        success: false,
        message: "Category and Sub Category are required fields"
      });
    }

    const categoryName = category.trim();
    const subCategoryName = subCategory.trim();
    const subCategory2Name = subCategory2 ? subCategory2.trim() : null;

    // Reference to the main categories collection
    const categoriesRef = realtimeDB.ref('categories');
    
    // Create/Reference the main category collection
    const mainCategoryRef = categoriesRef.child(categoryName);
    
    // Create/Reference the subcategory collection inside main category
    const subCategoryRef = mainCategoryRef.child(subCategoryName);

    let responseData = {
      category: categoryName,
      subCategory: subCategoryName,
      createdAt: admin.database.ServerValue.TIMESTAMP
    };

    if (subCategory2Name) {
      // If subCategory2 is provided, create it as a document inside subcategory
      const subCategory2Ref = subCategoryRef.child(subCategory2Name);
      
      const subCategory2Data = {
        name: subCategory2Name,
        createdAt: admin.database.ServerValue.TIMESTAMP,
        id: Date.now().toString()
      };

      await subCategory2Ref.set(subCategory2Data);
      
      responseData.subCategory2 = subCategory2Name;
      responseData.id = subCategory2Data.id;
      responseData.path = `categories/${categoryName}/${subCategoryName}/${subCategory2Name}`;
    } else {
      // If only subcategory is provided, create it with basic info
      const subCategoryData = {
        name: subCategoryName,
        createdAt: admin.database.ServerValue.TIMESTAMP,
        id: Date.now().toString()
      };

      // Check if subcategory already exists
      const subCategorySnapshot = await subCategoryRef.once('value');
      if (!subCategorySnapshot.exists()) {
        await subCategoryRef.child('_info').set(subCategoryData);
      }
      
      responseData.id = subCategoryData.id;
      responseData.path = `categories/${categoryName}/${subCategoryName}`;
    }

    // Also ensure main category has basic info
    const mainCategoryInfoRef = mainCategoryRef.child('_info');
    const mainCategorySnapshot = await mainCategoryInfoRef.once('value');
    if (!mainCategorySnapshot.exists()) {
      await mainCategoryInfoRef.set({
        name: categoryName,
        createdAt: admin.database.ServerValue.TIMESTAMP
      });
    }

    res.status(201).json({
      success: true,
      message: "Category structure created successfully",
      data: responseData
    });

  } catch (error) {
    console.error("Error adding category:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});

// GET API to retrieve all categories with hierarchical structure
app.get("/api/categories", async (req, res) => {
  try {
    const categoriesRef = realtimeDB.ref('categories');
    const snapshot = await categoriesRef.once('value');
        
    if (!snapshot.exists()) {
      return res.status(200).json({
        success: true,
        message: "No categories found",
        data: []
      });
    }

    const categories = [];

    // Parse the hierarchical structure
    snapshot.forEach((mainCategorySnapshot) => {
      const mainCategoryName = mainCategorySnapshot.key;
      
      mainCategorySnapshot.forEach((subCategorySnapshot) => {
        const subCategoryName = subCategorySnapshot.key;
        
        // Skip _info nodes
        if (subCategoryName === '_info') return;
        
        // Check if this subcategory has subcategory2 items
        const subCategoryData = subCategorySnapshot.val();
        
        if (typeof subCategoryData === 'object' && subCategoryData !== null) {
          // Check if it has _info and other items (subcategory2)
          let hasSubCategory2 = false;
          
          subCategorySnapshot.forEach((subCategory2Snapshot) => {
            const subCategory2Name = subCategory2Snapshot.key;
            
            if (subCategory2Name !== '_info') {
              hasSubCategory2 = true;
              // Add entry with subcategory2
              categories.push({
                id: `${mainCategoryName}_${subCategoryName}_${subCategory2Name}`,
                category: mainCategoryName,
                subCategory: subCategoryName,
                subCategory2: subCategory2Name,
                createdAt: subCategory2Snapshot.val().createdAt || admin.database.ServerValue.TIMESTAMP,
                path: `categories/${mainCategoryName}/${subCategoryName}/${subCategory2Name}`
              });
            }
          });
          
          // If no subcategory2 found, add just the subcategory
          if (!hasSubCategory2) {
            categories.push({
              id: `${mainCategoryName}_${subCategoryName}`,
              category: mainCategoryName,
              subCategory: subCategoryName,
              subCategory2: null,
              createdAt: subCategoryData._info?.createdAt || admin.database.ServerValue.TIMESTAMP,
              path: `categories/${mainCategoryName}/${subCategoryName}`
            });
          }
        }
      });
    });

    // Sort by creation date (newest first)
    categories.sort((a, b) => {
      const timeA = a.createdAt === admin.database.ServerValue.TIMESTAMP ? Date.now() : a.createdAt;
      const timeB = b.createdAt === admin.database.ServerValue.TIMESTAMP ? Date.now() : b.createdAt;
      return timeB - timeA;
    });

    res.status(200).json({
      success: true,
      message: "Categories retrieved successfully",
      data: categories
    });

  } catch (error) {
    console.error("Error retrieving categories:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});



//Add Books
// POST API to add a new book with images
app.post("/api/books", upload.array('images', 2), async (req, res) => {
  try {
    const {
      bookName,
      author,
      publisher,
      isbn,
      mrp,
      discountPrice,
      description,
      language,
      binding,
      publishingDate,
      totalPages,
      quantity,
      category // This should be the category ID from your form
    } = req.body;

    // Validation: Check required fields
    if (!bookName || !author || !mrp || !quantity || !category) {
      return res.status(400).json({
        success: false,
        message: "Book name, author, MRP, quantity, and category are required fields"
      });
    }

    // Validation: Check if at least one image is uploaded
    if (!req.files || req.files.length === 0) {
      return res.status(400).json({
        success: false,
        message: "At least one book image is required"
      });
    }

    // First, get the category details from the database
    const categoriesRef = realtimeDB.ref('categories');
    const categoriesSnapshot = await categoriesRef.once('value');
    
    let selectedCategoryData = null;
    
    // Find the category by ID
    if (categoriesSnapshot.exists()) {
      categoriesSnapshot.forEach((mainCategorySnapshot) => {
        const mainCategoryName = mainCategorySnapshot.key;
        
        mainCategorySnapshot.forEach((subCategorySnapshot) => {
          const subCategoryName = subCategorySnapshot.key;
          
          if (subCategoryName === '_info') return;
          
          const subCategoryData = subCategorySnapshot.val();
          
          if (typeof subCategoryData === 'object' && subCategoryData !== null) {
            subCategorySnapshot.forEach((subCategory2Snapshot) => {
              const subCategory2Name = subCategory2Snapshot.key;
              
              if (subCategory2Name !== '_info') {
                const categoryId = `${mainCategoryName}_${subCategoryName}_${subCategory2Name}`;
                if (categoryId === category) {
                  selectedCategoryData = {
                    id: categoryId,
                    category: mainCategoryName,
                    subCategory: subCategoryName,
                    subCategory2: subCategory2Name
                  };
                }
              }
            });
            
            // Check if it's a subcategory without subCategory2
            const categoryId = `${mainCategoryName}_${subCategoryName}`;
            if (categoryId === category && !selectedCategoryData) {
              selectedCategoryData = {
                id: categoryId,
                category: mainCategoryName,
                subCategory: subCategoryName,
                subCategory2: null
              };
            }
          }
        });
      });
    }

    if (!selectedCategoryData) {
      return res.status(400).json({
        success: false,
        message: "Invalid category selected"
      });
    }

    // Generate unique book ID
    const bookId = `book_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Upload images to Firebase Storage
    const imageUrls = [];
    const imagePromises = req.files.map(async (file, index) => {
      const fileName = `books/${bookId}/image_${index + 1}_${Date.now()}.${file.originalname.split('.').pop()}`;
      const fileUpload = bucket.file(fileName);
      
      const stream = fileUpload.createWriteStream({
        metadata: {
          contentType: file.mimetype,
          metadata: {
            bookId: bookId,
            imageIndex: index + 1
          }
        }
      });

      return new Promise((resolve, reject) => {
        stream.on('error', (error) => {
          console.error('Upload error:', error);
          reject(error);
        });

        stream.on('finish', async () => {
          try {
            // Make the file publicly accessible
            await fileUpload.makePublic();
            
            // Get the public URL
            const publicUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
            resolve({
              url: publicUrl,
              fileName: fileName,
              index: index + 1
            });
          } catch (error) {
            reject(error);
          }
        });

        stream.end(file.buffer);
      });
    });

    try {
      const uploadedImages = await Promise.all(imagePromises);
      imageUrls.push(...uploadedImages);
    } catch (uploadError) {
      console.error('Error uploading images:', uploadError);
      return res.status(500).json({
        success: false,
        message: "Error uploading images",
        error: uploadError.message
      });
    }

    // Calculate discount percentage
    const calculateDiscountPercentage = (mrpValue, discountPriceValue) => {
      const mrpNum = parseFloat(mrpValue) || 0;
      const discountNum = parseFloat(discountPriceValue) || 0;
      
      if (mrpNum > 0 && discountNum > 0 && discountNum < mrpNum) {
        const discount = ((mrpNum - discountNum) / mrpNum) * 100;
        return parseFloat(discount.toFixed(1));
      }
      return 0.0;
    };

    // Prepare book data
    const bookData = {
      id: bookId,
      bookName: bookName.trim(),
      author: author.trim(),
      publisher: publisher ? publisher.trim() : null,
      isbn: isbn ? isbn.trim() : null,
      pricing: {
        mrp: parseFloat(mrp),
        discountPrice: discountPrice ? parseFloat(discountPrice) : null,
        discountPercentage: calculateDiscountPercentage(mrp, discountPrice)
      },
      description: description ? description.trim() : null,
      language: language ? language.trim() : null,
      binding: binding || null,
      publishingDate: publishingDate || null,
      totalPages: totalPages ? parseInt(totalPages) : null,
      quantity: parseInt(quantity),
      category: selectedCategoryData,
      images: imageUrls,
      status: 'active',
      createdAt: admin.database.ServerValue.TIMESTAMP,
      updatedAt: admin.database.ServerValue.TIMESTAMP
    };

    // Store book data in Realtime Database
    const booksRef = realtimeDB.ref('books');
    await booksRef.child(bookId).set(bookData);

    // Response data (without internal Firebase references)
    const responseData = {
      ...bookData,
      createdAt: Date.now() // Convert ServerValue to actual timestamp for response
    };

    res.status(201).json({
      success: true,
      message: "Book added successfully",
      data: responseData
    });

  } catch (error) {
    console.error("Error adding book:", error);
    
    // If there was an error after uploading images, try to clean them up
    if (req.files && req.files.length > 0) {
      const bookId = `book_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
      req.files.forEach(async (file, index) => {
        try {
          const fileName = `books/${bookId}/image_${index + 1}_${Date.now()}.${file.originalname.split('.').pop()}`;
          await bucket.file(fileName).delete();
        } catch (deleteError) {
          console.error('Error cleaning up uploaded file:', deleteError);
        }
      });
    }

    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});


app.get("/api/books", async (req, res) => {
  try {
    const booksRef = realtimeDB.ref('books');
    const snapshot = await booksRef.once('value');

    if (!snapshot.exists()) {
      return res.status(200).json({
        success: true,
        message: "No books found",
        data: []
      });
    }

    const booksData = snapshot.val();
    const booksArray = Object.keys(booksData).map((key) => {
      return {
        id: key,
        ...booksData[key]
      };
    });

    // Optional: Sort by createdAt descending
    booksArray.sort((a, b) => b.createdAt - a.createdAt);

    res.status(200).json({
      success: true,
      message: "Books fetched successfully",
      data: booksArray
    });

  } catch (error) {
    console.error("Error fetching books:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});

app.get("/api/books/:id", async (req, res) => {
  try {
    const bookId = req.params.id;
    const bookRef = realtimeDB.ref(`books/${bookId}`);
    const snapshot = await bookRef.once('value');

    if (!snapshot.exists()) {
      return res.status(404).json({
        success: false,
        message: "Book not found",
      });
    }

    const bookData = snapshot.val();

    res.status(200).json({
      success: true,
      message: "Book fetched successfully",
      data: {
        id: bookId,
        ...bookData
      }
    });

  } catch (error) {
    console.error("Error fetching book:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});




//Help Section APis
// POST endpoint to handle help form submission
app.post('/api/help-request', upload.single('screenshot'), async (req, res) => {
  try {
    const { name, email, phone, orderId, problem } = req.body;
    
    if (!name || !phone || !problem) {
      return res.status(400).json({
        success: false,
        message: 'Name, phone, and problem description are required fields'
      });
    }

    const helpRequestId = uuidv4();
    const timestamp = new Date().toISOString();
    
    const helpRequestData = {
      id: helpRequestId,
      name: name.trim(),
      email: email ? email.trim() : null,
      phone: phone.trim(),
      orderId: orderId ? orderId.trim() : null,
      problem: problem.trim(),
      status: 'pending',
      createdAt: timestamp,
      updatedAt: timestamp,
      screenshotUrl: null
    };

    if (req.file) {
      try {
        const fileName = `help-screenshots/${helpRequestId}/${Date.now()}-${req.file.originalname}`;
        const file = bucket.file(fileName);

        const stream = file.createWriteStream({
          metadata: {
            contentType: req.file.mimetype,
            metadata: {
              helpRequestId,
              uploadedAt: timestamp
            }
          },
          resumable: false
        });

        await new Promise((resolve, reject) => {
          stream.on('error', (error) => {
            console.error('Error uploading screenshot:', error);
            reject(error);
          });

          stream.on('finish', resolve);
          stream.end(req.file.buffer);
        });

        await file.makePublic();
        helpRequestData.screenshotUrl = `https://storage.googleapis.com/${bucket.name}/${fileName}`;
        
      } catch (uploadError) {
        console.error('Screenshot upload failed:', uploadError);
        helpRequestData.screenshotUrl = null;
      }
    }

    // ✅ Store data in ONE PLACE ONLY
    const helpRequestRef = realtimeDB.ref(`helpRequests/${helpRequestId}`);
    await helpRequestRef.set(helpRequestData);

    res.status(201).json({
      success: true,
      message: 'Help request submitted successfully',
      data: {
        id: helpRequestId,
        status: 'pending',
        createdAt: timestamp,
        hasScreenshot: !!helpRequestData.screenshotUrl
      }
    });

  } catch (error) {
    console.error('Error processing help request:', error);
    
    if (error.message === 'Only image files are allowed!') {
      return res.status(400).json({
        success: false,
        message: 'Only image files are allowed for screenshots'
      });
    }
    
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).json({
        success: false,
        message: 'File size too large. Maximum allowed size is 10MB'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Internal server error. Please try again later.'
    });
  }
});

// GET endpoint to retrieve all help requests
app.get('/api/help-requests', async (req, res) => {
  try {
    const helpRequestsRef = realtimeDB.ref('helpRequests');
    const snapshot = await helpRequestsRef.once('value');
    const data = snapshot.val();

    if (!data) {
      return res.status(404).json({
        success: false,
        message: 'No help requests found'
      });
    }

    const helpRequests = Object.values(data).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    res.status(200).json({
      success: true,
      message: 'Help requests retrieved successfully',
      data: helpRequests
    });
  } catch (error) {
    console.error('Error retrieving help requests:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error while fetching help requests'
    });
  }
});


// PUT endpoint to update help request status (resolved or rejected)
app.put('/api/help-requests/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!status || !['resolved', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid or missing status. Allowed: resolved, rejected'
      });
    }

    const helpRequestRef = realtimeDB.ref(`helpRequests/${id}`);

    // Check if the help request exists
    const snapshot = await helpRequestRef.once('value');
    if (!snapshot.exists()) {
      return res.status(404).json({
        success: false,
        message: 'Help request not found'
      });
    }

    // Update status and timestamp
    await helpRequestRef.update({
      status,
      updatedAt: new Date().toISOString()
    });

    res.status(200).json({
      success: true,
      message: `Help request marked as ${status}`
    });

  } catch (error) {
    console.error('Error updating help request status:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});


//Signup / Login apis for users
// POST API endpoint for user registration
app.post('/api/users/register', async (req, res) => {
    try {
        const { name, phone, email, password } = req.body;

        // Validation
        const errors = [];

        // Name validation
        if (!name || !name.trim()) {
            errors.push('Name is required');
        }

        // Phone validation
        if (!phone || !phone.trim()) {
            errors.push('Phone number is required');
        } else if (!/^\d{10}$/.test(phone.replace(/\D/g, ''))) {
            errors.push('Please enter a valid 10-digit phone number');
        }

        // Email validation (optional)
        if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            errors.push('Please enter a valid email address');
        }

        // Password validation
        if (!password) {
            errors.push('Password is required');
        } else {
            const passwordValidation = {
                length: password.length >= 6,
                number: /\d/.test(password),
                letter: /[a-zA-Z]/.test(password),
                special: /[!@#$%^&*(),.?":{}|<>]/.test(password)
            };

            if (!Object.values(passwordValidation).every(v => v)) {
                errors.push('Password must be at least 6 characters long and contain at least one letter, one number, and one special character');
            }
        }

        // Return validation errors if any
        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors
            });
        }

        // Check if user already exists with the same phone number
        const existingUserSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(phone)
            .once('value');

        if (existingUserSnapshot.exists()) {
            return res.status(409).json({
                success: false,
                message: 'User with this phone number already exists'
            });
        }

        // Check if email is provided and already exists
        if (email) {
            const existingEmailSnapshot = await realtimeDB
                .ref('users')
                .orderByChild('email')
                .equalTo(email)
                .once('value');

            if (existingEmailSnapshot.exists()) {
                return res.status(409).json({
                    success: false,
                    message: 'User with this email already exists'
                });
            }
        }

        // Hash the password
        const saltRounds = 12;
        const hashedPassword = await bcrypt.hash(password, saltRounds);

        // Generate unique user ID
        const userId = realtimeDB.ref('users').push().key;

        // Prepare user data - only store frontend inputs
        const userData = {
            name: name.trim(),
            phone: phone,
            email: email || null,
            password: hashedPassword
        };

        // Save user to Firebase Realtime Database
        await realtimeDB.ref(`users/${userId}`).set(userData);

        // Log successful registration
        console.log(`New user registered: ${userId} - ${name} (${phone})`);

        // Return success response (exclude password)
        res.status(201).json({
            success: true,
            message: 'User registered successfully',
            data: {
                userId: userId,
                name: userData.name,
                phone: userData.phone,
                email: userData.email
            }
        });

    } catch (error) {
        console.error('Error registering user:', error);
        
        // Generic error response
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while registering user'
        });
    }
});


//Used in header nd signup sse api
app.get('/api/users', async (req, res) => {
  try {
    const { phone, email } = req.query;

    // Set SSE headers
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders(); // flush the headers to establish SSE with client

    if (!phone && !email) {
      res.write(`event: error\ndata: ${JSON.stringify({ message: 'Please provide phone or email to search user' })}\n\n`);
      return res.end();
    }

    const sendUserData = (snapshot, type) => {
      if (snapshot.exists()) {
        const data = snapshot.val();
        const userId = Object.keys(data)[0];
        const { password, ...userData } = data[userId];

        res.write(`event: user-found\ndata: ${JSON.stringify({
          success: true,
          message: `User found by ${type}`,
          data: { userId, ...userData }
        })}\n\n`);
      } else {
        res.write(`event: not-found\ndata: ${JSON.stringify({
          success: false,
          message: `User not found by ${type}`
        })}\n\n`);
      }

      res.end(); // Close connection after sending result
    };

    if (phone) {
      const snapshot = await realtimeDB
        .ref('users')
        .orderByChild('phone')
        .equalTo(phone)
        .once('value');

      return sendUserData(snapshot, 'phone');
    }

    if (email) {
      const snapshot = await realtimeDB
        .ref('users')
        .orderByChild('email')
        .equalTo(email)
        .once('value');

      return sendUserData(snapshot, 'email');
    }

  } catch (error) {
    console.error('Error checking user:', error);
    res.write(`event: error\ndata: ${JSON.stringify({ message: 'Internal server error while checking user' })}\n\n`);
    res.end();
  }
});



app.post('/api/users/login', async (req, res) => {
    try {
        const { phone, password } = req.body;

        // Basic validation
        if (!phone || !password) {
            return res.status(400).json({
                success: false,
                message: 'Phone and password are required'
            });
        }

        // Query user by phone
        const snapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(phone)
            .once('value');

        if (!snapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User with this phone number does not exist'
            });
        }

        const data = snapshot.val();
        const userId = Object.keys(data)[0];
        const user = data[userId];

        // Compare password
        const isMatch = await bcrypt.compare(password, user.password);
        if (!isMatch) {
            return res.status(401).json({
                success: false,
                message: 'Invalid phone or password'
            });
        }

        // Remove password before sending response
        const { password: _, ...safeUser } = user;

        return res.status(200).json({
            success: true,
            message: 'Login successful',
            data: {
                userId,
                ...safeUser
            }
        });

    } catch (error) {
        console.error('Login error:', error);
        return res.status(500).json({
            success: false,
            message: 'Internal server error'
        });
    }
});


//Review for book api
app.post("/api/books/:bookId/reviews", async (req, res) => {
  try {
    const { bookId } = req.params;
    const { userName, rating, comment, date } = req.body;

    // Basic validation
    if (!userName || !rating || !comment || !date) {
      return res.status(400).json({
        success: false,
        message: "Missing required review fields",
      });
    }

    // Generate unique review ID
    const reviewId = `review_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    const reviewData = {
      id: reviewId,
      userName,
      rating,
      comment,
      date,
    };

    // Save review under bookId -> reviews -> reviewId
    const reviewRef = realtimeDB.ref(`books/${bookId}/reviews/${reviewId}`);
    await reviewRef.set(reviewData);

    return res.status(201).json({
      success: true,
      message: "Review submitted successfully",
      data: reviewData,
    });
  } catch (error) {
    console.error("Error submitting review:", error);
    return res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message,
    });
  }
});

// Get reviews for a specific book
app.get("/api/books/:id/reviews", async (req, res) => {
  try {
    const bookId = req.params.id;
    const bookRef = realtimeDB.ref(`books/${bookId}/reviews`);
    const snapshot = await bookRef.once('value');
    
    if (!snapshot.exists()) {
      return res.status(200).json({
        success: true,
        message: "No reviews found for this book",
        data: []
      });
    }
    
    const reviewsData = snapshot.val();
    // Convert object to array with IDs
    const reviewsArray = Object.keys(reviewsData).map(key => ({
      id: key,
      ...reviewsData[key]
    }));
    
    res.status(200).json({
      success: true,
      message: "Reviews fetched successfully",
      data: reviewsArray
    });
    
  } catch (error) {
    console.error("Error fetching reviews:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
});



// Add to cart and add to wish list apis
// Add to Cart API
app.post('/api/users/cart/add', async (req, res) => {
  try {
    const { userPhone, bookId, quantity = 1 } = req.body;

    const errors = [];

    if (!userPhone?.trim()) errors.push('User phone is required');
    if (!bookId?.trim()) errors.push('Book ID is required');
    if (isNaN(quantity) || quantity < 1) errors.push('Quantity must be a positive number');

    if (errors.length > 0) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors
      });
    }

    // Fetch user and book data in parallel
    const [userSnap, bookSnap] = await Promise.all([
      realtimeDB.ref('users').orderByChild('phone').equalTo(userPhone).limitToFirst(1).once('value'),
      realtimeDB.ref(`books/${bookId}`).once('value')
    ]);

    if (!userSnap.exists()) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    if (!bookSnap.exists()) {
      return res.status(404).json({ success: false, message: 'Book not found' });
    }

    const userData = userSnap.val();
    const userId = Object.keys(userData)[0];

    const cartRef = realtimeDB.ref(`users/${userId}/cart/${bookId}`);
    const [existingCartItemSnap] = await Promise.all([cartRef.once('value')]);

    if (existingCartItemSnap.exists()) {
      return res.status(409).json({
        success: false,
        message: 'Book is already in your cart'
      });
    }

    const bookData = bookSnap.val();

    const cartItemData = {
      bookId,
      bookName: bookData.bookName,
      author: bookData.author,
      pricing: bookData.pricing,
      images: bookData.images,
      isbn: bookData.isbn,
      category: bookData.category,
      quantity,
      addedAt: Date.now(),
      updatedAt: Date.now()
    };

    await cartRef.set(cartItemData);

    res.status(201).json({
      success: true,
      message: 'Book added to cart successfully',
      data: {
        bookId,
        bookName: bookData.bookName,
        quantity,
        action: 'added'
      }
    });

  } catch (error) {
    console.error('Error adding to cart:', error);
    res.status(500).json({
      success: false,
      message: 'Internal server error occurred while adding to cart'
    });
  }
});


// Add to Wishlist API
app.post('/api/users/wishlist/add', async (req, res) => {
    try {
        const { userPhone, bookId } = req.body;

        // Quick validation without arrays for better performance
        if (!userPhone?.trim()) {
            return res.status(400).json({
                success: false,
                message: 'User phone is required'
            });
        }

        if (!bookId?.trim()) {
            return res.status(400).json({
                success: false,
                message: 'Book ID is required'
            });
        }

        // Fetch user, book, and check existing wishlist item in parallel for maximum speed
        const [userSnapshot, bookSnapshot] = await Promise.all([
            realtimeDB
                .ref('users')
                .orderByChild('phone')
                .equalTo(userPhone)
                .limitToFirst(1) // Limit to first match for faster query
                .once('value'),
            realtimeDB
                .ref(`books/${bookId}`)
                .once('value')
        ]);

        // Early return for user not found
        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Early return for book not found
        if (!bookSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'Book not found'
            });
        }

        // Get user ID and book data
        const userId = Object.keys(userSnapshot.val())[0];
        const bookData = bookSnapshot.val();

        // Use transaction for atomic check-and-set operation
        const result = await realtimeDB
            .ref(`users/${userId}/wishlist/${bookId}`)
            .transaction((currentValue) => {
                // If item already exists, abort transaction
                if (currentValue !== null) {
                    return; // Abort transaction
                }
                
                // Item doesn't exist, create it with minimal data
                return {
                    bookId: bookId,
                    bookName: bookData.bookName,
                    author: bookData.author,
                    pricing: bookData.pricing,
                    images: bookData.images,
                    isbn: bookData.isbn,
                    category: bookData.category,
                    addedAt: Date.now()
                };
            });

        // Check if transaction was committed
        if (!result.committed) {
            return res.status(409).json({
                success: false,
                message: 'Book is already in your wishlist'
            });
        }

        // Log successful addition (async, doesn't block response)
        setImmediate(() => {
            console.log(`Book ${bookId} added to wishlist for user ${userId}`);
        });

        // Return success response immediately
        res.status(201).json({
            success: true,
            message: 'Book added to wishlist successfully',
            data: {
                bookId: bookId,
                bookName: bookData.bookName,
                action: 'added'
            }
        });

    } catch (error) {
        console.error('Error adding to wishlist:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while adding to wishlist'
        });
    }
});

// Get Cart Items API
app.get('/api/users/cart/:userPhone', async (req, res) => {
    try {
        const { userPhone } = req.params;

        // Validation
        if (!userPhone || !userPhone.trim()) {
            return res.status(400).json({
                success: false,
                message: 'User phone is required'
            });
        }

        // Check if user exists
        const userSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(userPhone)
            .once('value');

        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Get user ID
        const userId = Object.keys(userSnapshot.val())[0];

        // Get cart items
        const cartSnapshot = await realtimeDB
            .ref(`users/${userId}/cart`)
            .once('value');

        const cartItems = cartSnapshot.exists() ? cartSnapshot.val() : {};
        const cartArray = Object.keys(cartItems).map(key => ({
            ...cartItems[key],
            cartItemId: key
        }));

        // Return cart items
        res.status(200).json({
            success: true,
            message: 'Cart items retrieved successfully',
            data: cartArray,
            count: cartArray.length
        });

    } catch (error) {
        console.error('Error fetching cart items:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while fetching cart items'
        });
    }
});

// Get Wishlist Items API
app.get('/api/users/wishlist/:userPhone', async (req, res) => {
    try {
        const { userPhone } = req.params;

        // Validation
        if (!userPhone || !userPhone.trim()) {
            return res.status(400).json({
                success: false,
                message: 'User phone is required'
            });
        }

        // Check if user exists
        const userSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(userPhone)
            .once('value');

        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Get user ID
        const userId = Object.keys(userSnapshot.val())[0];

        // Get wishlist items
        const wishlistSnapshot = await realtimeDB
            .ref(`users/${userId}/wishlist`)
            .once('value');

        const wishlistItems = wishlistSnapshot.exists() ? wishlistSnapshot.val() : {};
        const wishlistArray = Object.keys(wishlistItems).map(key => ({
            ...wishlistItems[key],
            wishlistItemId: key
        }));

        // Return wishlist items
        res.status(200).json({
            success: true,
            message: 'Wishlist items retrieved successfully',
            data: wishlistArray,
            count: wishlistArray.length
        });

    } catch (error) {
        console.error('Error fetching wishlist items:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while fetching wishlist items'
        });
    }
});

// Remove from Cart API
app.delete('/api/users/cart/remove', async (req, res) => {
    try {
        const { userPhone, bookId } = req.body;

        // Validation
        const errors = [];

        if (!userPhone || !userPhone.trim()) {
            errors.push('User phone is required');
        }

        if (!bookId || !bookId.trim()) {
            errors.push('Book ID is required');
        }

        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors
            });
        }

        // Check if user exists
        const userSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(userPhone)
            .once('value');

        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Get user ID
        const userId = Object.keys(userSnapshot.val())[0];

        // Remove from cart
        await realtimeDB
            .ref(`users/${userId}/cart/${bookId}`)
            .remove();

        res.status(200).json({
            success: true,
            message: 'Book removed from cart successfully'
        });

    } catch (error) {
        console.error('Error removing from cart:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while removing from cart'
        });
    }
});

// Remove from Wishlist API
app.delete('/api/users/wishlist/remove', async (req, res) => {
    try {
        const { userPhone, bookId } = req.body;

        // Validation
        const errors = [];

        if (!userPhone || !userPhone.trim()) {
            errors.push('User phone is required');
        }

        if (!bookId || !bookId.trim()) {
            errors.push('Book ID is required');
        }

        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors
            });
        }

        // Check if user exists
        const userSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(userPhone)
            .once('value');

        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Get user ID
        const userId = Object.keys(userSnapshot.val())[0];

        // Remove from wishlist
        await realtimeDB
            .ref(`users/${userId}/wishlist/${bookId}`)
            .remove();

        res.status(200).json({
            success: true,
            message: 'Book removed from wishlist successfully'
        });

    } catch (error) {
        console.error('Error removing from wishlist:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while removing from wishlist'
        });
    }
});


//Qunatity update for books in cart
app.put('/api/users/cart/update', async (req, res) => {
    try {
        const { userPhone, bookId, quantity } = req.body;

        // Validation
        const errors = [];

        if (!userPhone || !userPhone.trim()) {
            errors.push('User phone is required');
        }

        if (!bookId || !bookId.trim()) {
            errors.push('Book ID is required');
        }

        if (!quantity || typeof quantity !== 'number' || quantity < 1) {
            errors.push('Valid quantity (minimum 1) is required');
        }

        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                message: 'Validation failed',
                errors: errors
            });
        }

        // Check if user exists
        const userSnapshot = await realtimeDB
            .ref('users')
            .orderByChild('phone')
            .equalTo(userPhone)
            .once('value');

        if (!userSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'User not found'
            });
        }

        // Get user ID
        const userId = Object.keys(userSnapshot.val())[0];

        // Check if item exists in cart
        const cartItemSnapshot = await realtimeDB
            .ref(`users/${userId}/cart/${bookId}`)
            .once('value');

        if (!cartItemSnapshot.exists()) {
            return res.status(404).json({
                success: false,
                message: 'Item not found in cart'
            });
        }

        // Update quantity in cart
        await realtimeDB
            .ref(`users/${userId}/cart/${bookId}/quantity`)
            .set(quantity);

        res.status(200).json({
            success: true,
            message: 'Cart quantity updated successfully',
            data: {
                bookId: bookId,
                quantity: quantity
            }
        });

    } catch (error) {
        console.error('Error updating cart quantity:', error);
        
        res.status(500).json({
            success: false,
            message: 'Internal server error occurred while updating cart quantity'
        });
    }
});


//Bulk Order apis
// POST API to store bulk order
app.post('/api/bulkorder', async (req, res) => {
  try {
    const data = req.body;

    // Simple validation
    if (!data.name || !data.phone || !data.address || !data.pincode || !data.requirements) {
      return res.status(400).json({ message: 'Required fields missing' });
    }

    const newRef = realtimeDB.ref('bulkorders').push();
    await newRef.set({
      name: data.name,
      phone: data.phone,
      email: data.email || '',
      address: data.address,
      pincode: data.pincode,
      requirements: data.requirements,
      submittedAt: admin.database.ServerValue.TIMESTAMP
    });

    return res.status(200).json({ message: 'Bulk order submitted successfully' });
  } catch (err) {
    console.error('Error saving bulk order:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});

// GET API to fetch all bulk orders
app.get('/api/bulkorders', async (req, res) => {
  try {
    const snapshot = await realtimeDB.ref('bulkorders').once('value');

    if (!snapshot.exists()) {
      return res.status(404).json({ message: 'No bulk orders found' });
    }

    const data = snapshot.val();
    return res.status(200).json({ bulkorders: data });

  } catch (err) {
    console.error('Error fetching bulk orders:', err);
    return res.status(500).json({ message: 'Internal server error' });
  }
});


// PUT API to update bulk order status
app.put('/api/bulkorders/:orderId/status', async (req, res) => {
  try {
    const { orderId } = req.params;
    const { status } = req.body;

    // Validate orderId
    if (!orderId) {
      return res.status(400).json({ message: 'Order ID is required' });
    }

    // Validate status
    const allowedStatuses = ['inbox', 'attended', 'rejected'];
    if (!status || !allowedStatuses.includes(status)) {
      return res.status(400).json({ 
        message: 'Status is required and must be one of: inbox, attended, rejected' 
      });
    }

    // Check if the order exists in database
    const orderRef = realtimeDB.ref(`bulkorders/${orderId}`);
    const orderSnapshot = await orderRef.once('value');
    
    if (!orderSnapshot.exists()) {
      return res.status(404).json({ message: 'Bulk order not found' });
    }

    // Update the status directly in Firebase Realtime Database
    const updateData = {
      status: status,
      statusUpdatedAt: Date.now(),
      lastModified: Date.now()
    };

    // Perform the database update
    await orderRef.update(updateData);

    // Verify the update was successful by reading from database
    const updatedSnapshot = await orderRef.once('value');
    const updatedOrder = updatedSnapshot.val();

    // Log the database update
    console.log(`Order ${orderId} status updated to ${status} in database`);

    return res.status(200).json({ 
      success: true,
      message: 'Order status updated successfully in database',
      orderId: orderId,
      newStatus: status,
      statusUpdatedAt: updateData.statusUpdatedAt,
      updatedOrder: updatedOrder
    });

  } catch (err) {
    console.error('Error updating bulk order status in database:', err);
    return res.status(500).json({ 
      success: false,
      message: 'Failed to update status in database',
      error: err.message 
    });
  }
});


// address api
// POST: Save a new address
app.post('/api/users/addresses', async (req, res) => {
    const { userPhone, address } = req.body;

    if (!userPhone || !address) {
        return res.status(400).json({ success: false, message: 'Phone number and address are required' });
    }

    try {
        // Search for the user by phone number
        const usersRef = realtimeDB.ref('users');
        const snapshot = await usersRef.once('value');

        let userKey = null;
        let currentAddresses = {};

        snapshot.forEach((child) => {
            const userData = child.val();
            if (userData.phone === userPhone) {
                userKey = child.key;
                currentAddresses = userData.addresses || {};
            }
        });

        if (!userKey) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        const addressCount = Object.keys(currentAddresses).length;

        if (addressCount >= 4) {
            return res.status(400).json({ success: false, message: 'Maximum 4 addresses allowed' });
        }

        // Generate a unique ID for the address (using timestamp + random number)
        const uniqueAddressId = `addr_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        
        // Save the address with the unique ID
        await realtimeDB.ref(`users/${userKey}/addresses/${uniqueAddressId}`).set(address);

        return res.status(200).json({ 
            success: true, 
            message: 'Address saved successfully',
            addressId: uniqueAddressId 
        });

    } catch (error) {
        console.error('Error saving address:', error);
        return res.status(500).json({ success: false, message: 'Failed to save address' });
    }
});


// GET: Fetch all addresses for a user by phone
app.get('/api/users/addresses', async (req, res) => {
    const { phone } = req.query;
    
    try {
        const usersRef = realtimeDB.ref('users');
        const snapshot = await usersRef.once('value');
        
        let addresses = [];
        
        snapshot.forEach((child) => {
            const userData = child.val();
            if (userData.phone === phone) {
                const userAddresses = userData.addresses || {};
                
                // Convert to array with _id field
                addresses = Object.keys(userAddresses).map(key => ({
                    _id: key, // Use the unique key as _id
                    ...userAddresses[key]
                }));
            }
        });
        
        res.json({
            success: true,
            addresses: addresses
        });
        
    } catch (error) {
        console.error('Error fetching addresses:', error);
        res.status(500).json({
            success: false,
            message: 'Failed to fetch addresses'
        });
    }
});


// PUT: Update an existing address
app.put('/api/users/addresses', async (req, res) => {
    const { userPhone, addressId, address } = req.body;

    if (!userPhone || !addressId || !address) {
        return res.status(400).json({ 
            success: false, 
            message: 'Phone number, address ID, and address data are required' 
        });
    }

    try {
        // Search for the user by phone number
        const usersRef = realtimeDB.ref('users');
        const snapshot = await usersRef.once('value');

        let userKey = null;
        let currentAddresses = {};

        snapshot.forEach((child) => {
            const userData = child.val();
            if (userData.phone === userPhone) {
                userKey = child.key;
                currentAddresses = userData.addresses || {};
            }
        });

        if (!userKey) {
            return res.status(404).json({ 
                success: false, 
                message: 'User not found' 
            });
        }

        // Check if the address exists (addressId is the unique key)
        if (!currentAddresses[addressId]) {
            return res.status(404).json({ 
                success: false, 
                message: 'Address not found' 
            });
        }

        // Update the address
        await realtimeDB.ref(`users/${userKey}/addresses/${addressId}`).set(address);

        return res.status(200).json({ 
            success: true, 
            message: 'Address updated successfully' 
        });

    } catch (error) {
        console.error('Error updating address:', error);
        return res.status(500).json({ 
            success: false, 
            message: 'Failed to update address' 
        });
    }
});

// DELETE: Delete an address
app.delete('/api/users/addresses', async (req, res) => {
    const { userPhone, addressId } = req.body;

    if (!userPhone || !addressId) {
        return res.status(400).json({ 
            success: false, 
            message: 'Phone number and address ID are required' 
        });
    }

    try {
        // Search for the user by phone number
        const usersRef = realtimeDB.ref('users');
        const snapshot = await usersRef.once('value');

        let userKey = null;
        let currentAddresses = {};

        snapshot.forEach((child) => {
            const userData = child.val();
            if (userData.phone === userPhone) {
                userKey = child.key;
                currentAddresses = userData.addresses || {};
            }
        });

        if (!userKey) {
            return res.status(404).json({ 
                success: false, 
                message: 'User not found' 
            });
        }

        // Check if the address exists
        if (!currentAddresses[addressId]) {
            return res.status(404).json({ 
                success: false, 
                message: 'Address not found' 
            });
        }

        // Delete the address
        await realtimeDB.ref(`users/${userKey}/addresses/${addressId}`).remove();

        return res.status(200).json({ 
            success: true, 
            message: 'Address deleted successfully' 
        });

    } catch (error) {
        console.error('Error deleting address:', error);
        return res.status(500).json({ 
            success: false, 
            message: 'Failed to delete address' 
        });
    }
});



//User order book apis
app.post('/api/users/orders', async (req, res) => {
    const { 
        userPhone, 
        selectedAddressId, 
        checkoutItems, 
        orderSummary,
        paymentMethod = 'Cash on Delivery' 
    } = req.body;

    // Validate required fields
    if (!userPhone || !selectedAddressId || !checkoutItems || !orderSummary) {
        return res.status(400).json({ 
            success: false, 
            message: 'Phone number, address ID, checkout items, and order summary are required' 
        });
    }

    if (!Array.isArray(checkoutItems) || checkoutItems.length === 0) {
        return res.status(400).json({ 
            success: false, 
            message: 'At least one item is required for the order' 
        });
    }

    try {
        // Search for the user by phone number
        const usersRef = realtimeDB.ref('users');
        const snapshot = await usersRef.once('value');

        let userKey = null;
        let userData = null;

        snapshot.forEach((child) => {
            const data = child.val();
            if (data.phone === userPhone) {
                userKey = child.key;
                userData = data;
            }
        });

        if (!userKey) {
            return res.status(404).json({ success: false, message: 'User not found' });
        }

        // Validate selected address exists
        const userAddresses = userData.addresses || {};
        const selectedAddress = userAddresses[selectedAddressId];
        
        if (!selectedAddress) {
            return res.status(400).json({ 
                success: false, 
                message: 'Selected address not found' 
            });
        }

        // Generate unique order ID
        const orderId = `ORD_${Date.now()}_${Math.random().toString(36).substr(2, 9).toUpperCase()}`;
        const orderDate = new Date().toISOString();

        // Process checkout items to store only necessary information
        const processedItems = checkoutItems.map(item => ({
            bookId: item.bookId,
            bookName: item.bookName || 'Unknown Title',
            author: item.author || 'Unknown Author',
            quantity: item.quantity || 1,
            pricing: {
                mrp: item.pricing?.mrp || 0,
                discountPrice: item.pricing?.discountPrice || 0,
                discountPercentage: item.pricing?.discountPercentage || 0
            },
            itemTotal: (item.pricing?.discountPrice || 0) * (item.quantity || 1),
            image: item.images?.[0]?.url || null
        }));

        // Create order object
        const orderDetails = {
            orderId: orderId,
            orderDate: orderDate,
            orderStatus: 'Confirmed', // Can be: Confirmed, Processing, Shipped, Delivered, Cancelled
            
            // User Information
            userInfo: {
                name: userData.name || 'User',
                phone: userPhone,
                email: userData.email || ''
            },
            
            // Delivery Address
            deliveryAddress: {
                addressId: selectedAddressId,
                ...selectedAddress
            },
            
            // Order Items
            items: processedItems,
            
            // Order Summary
            summary: {
                totalItems: orderSummary.totalItems || processedItems.reduce((sum, item) => sum + item.quantity, 0),
                totalMRP: orderSummary.totalMRP || 0,
                totalDiscount: orderSummary.totalDiscount || 0,
                totalDiscountPrice: orderSummary.totalDiscountPrice || 0,
                deliveryCharges: orderSummary.deliveryCharges || 0,
                finalTotal: orderSummary.finalTotal || orderSummary.totalDiscountPrice || 0,
                discountPercentage: orderSummary.discountPercentage || 0,
                selectedCount: processedItems.length,
                freeDelivery: true // Always true based on your checkout component
            },
            
            // Payment Information
            payment: {
                method: paymentMethod,
                status: paymentMethod === 'Cash on Delivery' ? 'Pending' : 'Completed',
                amount: orderSummary.finalTotal || orderSummary.totalDiscountPrice || 0
            },
            
            // Timestamps
            timestamps: {
                ordered: orderDate,
                confirmed: orderDate,
                lastUpdated: orderDate
            },
            
            // Additional Information
            metadata: {
                source: 'web_checkout',
                version: '1.0'
            }
        };

        // Save the order to user's orders collection
        await realtimeDB.ref(`users/${userKey}/orders/${orderId}`).set(orderDetails);

        // Optionally, you can also maintain a global orders collection for admin purposes
        await realtimeDB.ref(`orders/${orderId}`).set({
            ...orderDetails,
            userKey: userKey
        });

        // Return success response with order details
        return res.status(201).json({
            success: true,
            message: 'Order placed successfully',
            data: {
                orderId: orderId,
                orderDate: orderDate,
                totalAmount: orderDetails.payment.amount,
                itemCount: processedItems.length,
                deliveryAddress: orderDetails.deliveryAddress,
                estimatedDelivery: getEstimatedDeliveryDate() // Helper function
            }
        });

    } catch (error) {
        console.error('Error saving order:', error);
        return res.status(500).json({ 
            success: false, 
            message: 'Failed to save order. Please try again.' 
        });
    }
});

// Helper function to calculate estimated delivery date
function getEstimatedDeliveryDate() {
    const today = new Date();
    const deliveryDate = new Date(today);
    deliveryDate.setDate(today.getDate() + 3); // 3 days from now
    
    return deliveryDate.toISOString().split('T')[0]; // Return YYYY-MM-DD format
}


app.listen(port, () => {
  console.log(`Port started on http://localhost:${port}`);
});