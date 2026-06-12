
import { useEffect, useRef, useState } from 'react'
import './App.css'


interface Messages {
  text: string,
  username: string,
  isSelf: boolean,
  isSystem: boolean
}

function App() {
  const [socket, setSocket] = useState<WebSocket | null>(null);
  const [roomId, setRoomId] = useState("");
  const [inputRoomId, setInputRoomId] = useState("");
  const [username, setUsername] = useState("");
  const [messages, setMessages] = useState<Messages[]>([]);
  const [hasJoined, setHasJoined] = useState(false);
  const inputRef = useRef(null);

  useEffect(() => {
    const ws = new WebSocket("ws://localhost:8080");
    setSocket(ws);

    ws.onmessage = (ev) => {
      const data = JSON.parse(ev.data);

      if (data.type === "room-generated") {
        // Auto-fill the room ID input with the generated room ID
        setInputRoomId(data.payload.roomId);
      }

      if (data.type === "joined") {
        setRoomId(data.payload.roomId);
        setHasJoined(true);
      }

      if (data.type === "chat") {
        setMessages(prev => [...prev, {
          text: data.payload.message,
          username: data.payload.username,
          isSelf: data.payload.isSelf,
          isSystem: false
        }]);
      }

      if (data.type === "user-joined" || data.type === "user-left") {
        // Show system messages like "Alice joined the room"
        setMessages(prev => [...prev, {
          text: data.payload.message,
          username: "System",
          isSelf: false,
          isSystem: true
        }]);
      }
    };

    return () => ws.close();

  }, []);


  //function to ask server to create a room for user
  function generateRoom(){
    if(!socket) return;
    socket.send(JSON.stringify({type: "generate-room"}));
  }

  // Join a room using the room ID we either generated or typed in
  function joinRoom() {
    if (!socket || !inputRoomId || !username) return;
    socket.send(JSON.stringify({
      type: "join",
      payload: { roomId: inputRoomId, username }
    }));
  }

  // Send a chat message to everyone in our room
  function sendMessage() {
    const msg = inputRef.current?.value;
    if (!socket || !msg) return;

    socket.send(JSON.stringify({
      type: "chat",
      payload: { message: msg }
    }));

    if (inputRef.current) inputRef.current?.value = "";
  }




  return (
    <div className="flex justify-center items-center h-screen w-screen bg-gray-200">

    {/* Step 1: Enter username, generate/enter room ID, then join */}
    {!hasJoined ? (
      <div className="bg-white rounded-lg p-8 flex flex-col gap-4 w-96">
        <h1 className="text-xl font-bold text-center mb-2">Join a Room</h1>

        {/* Username Input */}
        <input
          type="text"
          placeholder="Enter your username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="border p-2 rounded"
        />

        {/* Room ID Input */}
        <input
          type="text"
          placeholder="Enter Room ID or generate one"
          value={inputRoomId}
          onChange={(e) => setInputRoomId(e.target.value)}
          className="border p-2 rounded"
        />

        {/* Generate Room ID Button */}
        <button
          onClick={generateRoom}
          className="bg-emerald-500 text-white px-4 py-2 rounded cursor-pointer">

          Generate Room ID

        </button>

        {/* Join Room Button */}
        <button
          onClick={joinRoom}
          className="bg-cyan-600 text-white px-4 py-2 rounded cursor-pointer">

          Join Room

        </button>
      </div>
    ) : (

      //Chat UI after joining
      
      <div className="bg-white rounded-lg p-8 flex flex-col gap-4 w-120 h-[600px]">
        <h1 className="text-xl font-bold">Room: {roomId}</h1>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto flex flex-col gap-2">

          {messages.map((msg, idx) => (

              <div key={idx} className={`flex ${msg.isSelf ? "justify-end" : "justify-start"}`}>

                {/* System messages like "rahul joined the room" */}

                {msg.isSystem ? (

                  <p className="text-gray-400 text-sm text-center w-full">{msg.text}</p>

                ) : (

                <div className={`p-2 rounded-lg max-w-xs ${msg.isSelf ? "bg-cyan-600 text-white" : "bg-gray-100"}`}>

                  {/* Show username only for messages from others */}
                  {!msg.isSelf && <p className="text-xs font-bold">{msg.username}</p>}

                  <p>{msg.text}</p>

                </div>

                )}

              </div>

          ))}

        </div>

        {/* Message Input */}
        <div className="flex gap-2">

          <input
            ref={inputRef}
            type="text"
            placeholder="Type your message..."
            className="border p-2 rounded flex-1"
            onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          />

          <button
            onClick={sendMessage}
            className="bg-cyan-600 text-white px-4 py-2 rounded cursor-pointer">

            Send
            
          </button>

        </div>
      </div>
      )}
    </div>
    );



  // const [socket, setSocket] = useState();
  // const inputRef = useRef<HTMLInputElement>();

  // //we want to send msgs to the backend
  // function sendMessage(){
  //   const msg = inputRef.current?.value;

  //   //for this we want the socket/channel formed btwn server and client
  //   //so we store it in a state variable
  //   if(!socket) return;
    
  //   //@ts-ignore
  //   socket.send(msg);
  // }

  // //we want that on mounting of dom, we get connected to our ws-backend
  // useEffect(() => {
  //   const ws = new WebSocket("ws://localhost:8080");
  //   setSocket(ws);

  //   //when there is a msg from server for us , we display it using alert
  //   ws.onmessage = (ev) => {
  //     console.log(ev.data);
  //   }
    
  // },[])

  // return (
  //   <div className='flex justify-center items-center h-screen w-screen'>

  //     <div className='bg-gray-100 rounded-lg p-8'>
  //       <input ref={inputRef} 
  //       type='text' 
  //       placeholder='Message...'
  //       className='border p-2 mr-2'>
  //       </input>

  //       <button 
  //         onClick={sendMessage}
  //         className='bg-blue-500 rounded text-white px-4 py-2'>
  //           Send
  //       </button>
  //     </div>

  //   </div>
  // )
}

export default App
